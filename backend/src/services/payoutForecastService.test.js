'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const proxyquire = require('proxyquire').noCallThru();

const dayjs = require('dayjs');

const CAMPAIGN_ID = '22222222-2222-2222-2222-222222222222';

function calculateNextRunTime(fromDate, cadence) {
  const current = dayjs(fromDate);
  switch (String(cadence || '').toLowerCase()) {
    case 'daily':
      return current.add(1, 'day').toDate();
    case 'weekly':
      return current.add(1, 'week').toDate();
    case 'biweekly':
      return current.add(2, 'weeks').toDate();
    case 'monthly':
      return current.add(1, 'month').toDate();
    case 'quarterly':
      return current.add(3, 'months').toDate();
    case 'yearly':
      return current.add(1, 'year').toDate();
    default:
      return current.add(1, 'month').toDate();
  }
}

function buildService(queries) {
  return proxyquire('../services/payoutForecastService', {
    '../config/database': {
      query: async (text, params) => {
        for (const { match, result } of queries) {
          if (text.includes(match)) return typeof result === 'function' ? result(params) : result;
        }
        return { rows: [] };
      },
    },
    '../utils/TtlCache': {
      TtlCache: class {
        wrap(_key, fn) { return fn(); }
        invalidatePrefix() {}
      },
    },
    './payoutScheduleService': {
      calculateNextRunTime,
    },
  });
}

test('getReserveBreakdown sums fees, pending withdrawals, and scheduled payouts', async () => {
  const svc = buildService([
    { match: 'FROM campaigns', result: { rows: [{
      id: CAMPAIGN_ID, raised_amount: '1000', target_amount: '5000',
      asset_type: 'USDC', status: 'active', deadline: null,
      wallet_mode: 'standard', contract_id: null, created_at: new Date(),
    }] } },
    { match: 'SUM(platform_fee_amount)', result: { rows: [{ total_fees: '25' }] } },
    { match: 'FROM withdrawal_requests', result: { rows: [{ pending_amount: '100', pending_count: 1 }] } },
    { match: 'FROM recurring_payout_schedules', result: { rows: [{
      id: 'sched-1', amount: '50', percentage: null, asset_type: 'USDC',
      cadence: 'monthly', next_run_at: new Date(), status: 'active',
    }] } },
    { match: 'FROM treasury_policies', result: { rows: [{
      min_hold_days: 7, max_single_withdrawal_pct: 50,
      withdrawal_cooldown_hours: 24, require_auditor_for_above: '500',
    }] } },
  ]);

  const out = await svc.getReserveBreakdown(CAMPAIGN_ID);
  assert.equal(out.balance, 1000);
  assert.equal(out.reserve, 175);            // 25 + 100 + 50
  assert.equal(out.available, 825);
  assert.equal(out.breakdown.platform_fees, 25);
  assert.equal(out.breakdown.pending_withdrawals, 100);
  assert.equal(out.breakdown.scheduled_payouts, 50);
  assert.equal(out.constraints.min_hold_days, 7);
  assert.equal(out.constraints.wallet_mode, 'standard');
});

test('getReserveBreakdown caps reserve at balance when obligations exceed funds', async () => {
  const svc = buildService([
    { match: 'FROM campaigns', result: { rows: [{
      id: CAMPAIGN_ID, raised_amount: '100', target_amount: '5000',
      asset_type: 'USDC', status: 'active', deadline: null,
      wallet_mode: 'contract', contract_id: 'CABC', created_at: new Date(),
    }] } },
    { match: 'SUM(platform_fee_amount)', result: { rows: [{ total_fees: '500' }] } },
    { match: 'FROM withdrawal_requests', result: { rows: [{ pending_amount: '0', pending_count: 0 }] } },
    { match: 'FROM recurring_payout_schedules', result: { rows: [] } },
    { match: 'FROM treasury_policies', result: { rows: [] } },
  ]);

  const out = await svc.getReserveBreakdown(CAMPAIGN_ID);
  assert.equal(out.reserve, 100);
  assert.equal(out.available, 0);
  assert.equal(out.constraints.wallet_mode, 'contract');
  assert.equal(out.constraints.contract_id, 'CABC');
});

test('getReserveBreakdown uses percentage for schedules that lack a fixed amount', async () => {
  const svc = buildService([
    { match: 'FROM campaigns', result: { rows: [{
      id: CAMPAIGN_ID, raised_amount: '1000', target_amount: '5000',
      asset_type: 'USDC', status: 'active', deadline: null,
      wallet_mode: 'standard', contract_id: null, created_at: new Date(),
    }] } },
    { match: 'SUM(platform_fee_amount)', result: { rows: [{ total_fees: '0' }] } },
    { match: 'FROM withdrawal_requests', result: { rows: [{ pending_amount: '0', pending_count: 0 }] } },
    { match: 'FROM recurring_payout_schedules', result: { rows: [{
      id: 'sched-pct', amount: null, percentage: '10', asset_type: 'USDC',
      cadence: 'monthly', next_run_at: new Date(), status: 'active',
    }] } },
    { match: 'FROM treasury_policies', result: { rows: [] } },
  ]);

  const out = await svc.getReserveBreakdown(CAMPAIGN_ID);
  assert.equal(out.breakdown.scheduled_payouts, 100); // 10% of 1000
});

test('getReserveBreakdown returns null for missing or deleted campaigns', async () => {
  const svc = buildService([
    { match: 'FROM campaigns', result: { rows: [] } },
  ]);
  const out = await svc.getReserveBreakdown(CAMPAIGN_ID);
  assert.equal(out, null);
});

test('getPayoutForecast projects scheduled payouts across the horizon', async () => {
  const svc = buildService([
    { match: 'FROM campaigns', result: { rows: [{
      id: CAMPAIGN_ID, raised_amount: '1000', target_amount: '5000',
      asset_type: 'USDC', status: 'active', deadline: null,
      wallet_mode: 'standard', contract_id: null, created_at: new Date(),
    }] } },
    { match: 'SUM(platform_fee_amount)', result: { rows: [{ total_fees: '0' }] } },
    { match: 'FROM withdrawal_requests', result: { rows: [{ pending_amount: '0', pending_count: 0 }] } },
    { match: 'FROM recurring_payout_schedules', result: { rows: [{
      id: 'sched-1', amount: '100', percentage: null, asset_type: 'USDC',
      cadence: 'monthly', next_run_at: new Date(), status: 'active',
    }] } },
    { match: 'FROM treasury_policies', result: { rows: [] } },
  ]);

  const out = await svc.getPayoutForecast(CAMPAIGN_ID, { horizonMonths: 3 });
  assert.equal(out.horizon_months, 3);
  assert.equal(out.months.length, 3);
  assert.equal(out.months[0].projected_payout, 100);
  assert.equal(out.months[1].projected_payout, 100);
  assert.equal(out.months[2].projected_payout, 100);
  assert.equal(out.projected_total_payout, 300);
});

test('getPayoutForecast stops paying when projected balance hits zero', async () => {
  const svc = buildService([
    { match: 'FROM campaigns', result: { rows: [{
      id: CAMPAIGN_ID, raised_amount: '150', target_amount: '5000',
      asset_type: 'USDC', status: 'active', deadline: null,
      wallet_mode: 'standard', contract_id: null, created_at: new Date(),
    }] } },
    { match: 'SUM(platform_fee_amount)', result: { rows: [{ total_fees: '0' }] } },
    { match: 'FROM withdrawal_requests', result: { rows: [{ pending_amount: '0', pending_count: 0 }] } },
    { match: 'FROM recurring_payout_schedules', result: { rows: [{
      id: 'sched-1', amount: '100', percentage: null, asset_type: 'USDC',
      cadence: 'monthly', next_run_at: new Date(), status: 'active',
    }] } },
    { match: 'FROM treasury_policies', result: { rows: [] } },
  ]);

  const out = await svc.getPayoutForecast(CAMPAIGN_ID, { horizonMonths: 3 });
  assert.equal(out.months[0].projected_payout, 100);
  assert.equal(out.months[1].projected_payout, 50);  // balance caps
  assert.equal(out.months[2].projected_payout, 0);
  assert.equal(out.months[2].projected_balance_after, 0);
});

test('normalizeCadence returns months-per-run for supported cadences', async () => {
  const svc = buildService([]);
  assert.ok(svc.normalizeCadence('monthly') > 0);
  assert.ok(svc.normalizeCadence('WEEKLY') > 0);
  assert.ok(svc.normalizeCadence('daily') > 0);
  assert.equal(svc.normalizeCadence('bogus'), null);
  assert.equal(svc.normalizeCadence(null), null);
});

test('getPayoutForecast buckets weekly schedule occurrences from next_run_at', async () => {
  const svc = buildService([
    { match: 'FROM campaigns', result: { rows: [{
      id: CAMPAIGN_ID, raised_amount: '5000', target_amount: '10000',
      asset_type: 'USDC', status: 'active', deadline: null,
      wallet_mode: 'standard', contract_id: null, created_at: new Date(),
    }] } },
    { match: 'SUM(platform_fee_amount)', result: { rows: [{ total_fees: '0' }] } },
    { match: 'FROM withdrawal_requests', result: { rows: [{ pending_amount: '0', pending_count: 0 }] } },
    { match: 'FROM recurring_payout_schedules', result: { rows: [{
      id: 'sched-weekly', amount: '10', percentage: null, asset_type: 'USDC',
      cadence: 'weekly', next_run_at: '2026-01-03T12:00:00.000Z', status: 'active',
    }] } },
    { match: 'FROM treasury_policies', result: { rows: [] } },
  ]);

  // Jan 2026 has 5 Saturdays: 3, 10, 17, 24, 31. Feb has 4: 7, 14, 21, 28.
  const out = await svc.getPayoutForecast(CAMPAIGN_ID, {
    horizonMonths: 2,
    now: '2026-01-01T00:00:00.000Z',
  });
  assert.equal(out.months[0].month, '2026-01');
  assert.equal(out.months[0].payouts.length, 5);
  assert.equal(out.months[0].projected_payout, 50);
  assert.equal(out.months[1].month, '2026-02');
  assert.equal(out.months[1].payouts.length, 4);
  assert.equal(out.months[1].projected_payout, 40);
  assert.equal(out.projected_total_payout, 90);
});

test('getPayoutForecast places quarterly, yearly, and future-start schedules in exact months', async () => {
  const executedQueries = [];
  const svc = proxyquire('../services/payoutForecastService', {
    '../config/database': {
      query: async text => {
        executedQueries.push(text);
        if (text.includes('FROM campaigns')) {
          return { rows: [{
            id: CAMPAIGN_ID, raised_amount: '10000', target_amount: '20000',
            asset_type: 'USDC', status: 'active', deadline: null,
            wallet_mode: 'standard', contract_id: null, created_at: new Date(),
          }] };
        }
        if (text.includes('SUM(platform_fee_amount)')) return { rows: [{ total_fees: '0' }] };
        if (text.includes('FROM withdrawal_requests')) return { rows: [{ pending_amount: '0', pending_count: 0 }] };
        if (text.includes('FROM recurring_payout_schedules')) {
          return { rows: [
            {
              id: 'sched-quarterly', amount: '200', percentage: null, asset_type: 'USDC',
              cadence: 'quarterly', next_run_at: '2026-03-15T00:00:00.000Z', status: 'active',
            },
            {
              id: 'sched-yearly', amount: '500', percentage: null, asset_type: 'USDC',
              cadence: 'yearly', next_run_at: '2026-08-01T00:00:00.000Z', status: 'active',
            },
            {
              id: 'sched-future', amount: '100', percentage: null, asset_type: 'USDC',
              cadence: 'monthly', next_run_at: '2026-05-10T00:00:00.000Z', status: 'active',
            },
          ] };
        }
        return { rows: [] };
      },
    },
    '../utils/TtlCache': {
      TtlCache: class { wrap(_key, fn) { return fn(); } invalidatePrefix() {} },
    },
    './payoutScheduleService': { calculateNextRunTime },
  });

  const out = await svc.getPayoutForecast(CAMPAIGN_ID, {
    horizonMonths: 12,
    now: '2026-01-10T00:00:00.000Z',
  });

  const byMonth = Object.fromEntries(out.months.map(m => [m.month, m]));
  // Jan & Feb: nothing
  assert.equal(byMonth['2026-01'].projected_payout, 0);
  assert.equal(byMonth['2026-02'].projected_payout, 0);
  // Mar: quarterly (200)
  assert.equal(byMonth['2026-03'].projected_payout, 200);
  assert.deepEqual(byMonth['2026-03'].payouts.map(p => p.schedule_id), ['sched-quarterly']);
  // May: future monthly starts (100)
  assert.equal(byMonth['2026-05'].projected_payout, 100);
  // Jun: quarterly (200) + monthly (100)
  assert.equal(byMonth['2026-06'].projected_payout, 300);
  // Aug: yearly (500) + monthly (100)
  assert.equal(byMonth['2026-08'].projected_payout, 600);
  assert.equal(byMonth['2026-09'].projected_payout, 300);
  assert.equal(byMonth['2026-12'].projected_payout, 300);

  // Strictly read-only: only SELECT queries executed
  for (const sql of executedQueries) {
    assert.match(sql.trim(), /^SELECT\b/i);
  }
});

test('getPayoutForecast includes overdue obligations in first month and respects remaining cap', async () => {
  const svc = buildService([
    { match: 'FROM campaigns', result: { rows: [{
      id: CAMPAIGN_ID, raised_amount: '1000', target_amount: '5000',
      asset_type: 'USDC', status: 'active', deadline: null,
      wallet_mode: 'standard', contract_id: null, created_at: new Date(),
    }] } },
    { match: 'SUM(platform_fee_amount)', result: { rows: [{ total_fees: '0' }] } },
    { match: 'FROM withdrawal_requests', result: { rows: [{ pending_amount: '0', pending_count: 0 }] } },
    { match: 'FROM recurring_payout_schedules', result: { rows: [{
      id: 'sched-due', amount: '10', percentage: null, asset_type: 'USDC',
      cadence: 'weekly', next_run_at: '2026-11-01T00:00:00.000Z', status: 'active',
      max_occurrences: 3, occurrences_count: 1, timezone: 'UTC',
    }] } },
    { match: 'FROM treasury_policies', result: { rows: [] } },
  ]);
  const out = await svc.getPayoutForecast(CAMPAIGN_ID, {
    horizonMonths: 2,
    now: '2026-12-15T00:00:00.000Z',
  });
  assert.equal(out.months[0].month, '2026-12');
  assert.equal(out.months[0].projected_payout, 20);
  assert.deepEqual(out.months[0].payouts.map(p => p.scheduled_at), [
    '2026-11-01T00:00:00.000Z', '2026-11-08T00:00:00.000Z',
  ]);
  assert.equal(out.months[1].projected_payout, 0);
});
