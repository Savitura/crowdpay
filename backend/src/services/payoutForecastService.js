'use strict';

const db = require('../config/database');
const { TtlCache } = require('../utils/TtlCache');
const { calculateNextRunTime } = require('./payoutScheduleService');

const forecastCache = new TtlCache(5 * 60_000); // 5 minutes

const CADENCE_MONTHS = {
  daily: 1 / 30.4375,
  weekly: 1 / 4.345,
  biweekly: 2 / 4.345,
  monthly: 1,
  quarterly: 3,
  yearly: 12,
};

const MAX_OCCURRENCES_PER_SCHEDULE = 10_000;

function normalizeCadence(cadence) {
  if (!cadence) return null;
  const key = String(cadence).toLowerCase();
  return CADENCE_MONTHS[key] ?? null;
}

function projectScheduleOccurrences(schedule, horizonStart, horizonEnd) {
  if (!schedule.next_run_at) return [];
  let cursor = new Date(schedule.next_run_at);
  if (Number.isNaN(cursor.getTime())) return [];

  const cadence = String(schedule.cadence).toLowerCase();
  const timezone = schedule.timezone || 'UTC';
  const endDate = schedule.end_date ? new Date(schedule.end_date) : null;
  const hasValidEndDate = endDate !== null && !Number.isNaN(endDate.getTime());
  const maxRemaining =
    schedule.max_occurrences !== null && schedule.max_occurrences !== undefined
      ? Math.max(0, Number(schedule.max_occurrences) - Number(schedule.occurrences_count || 0))
      : Infinity;

  if (maxRemaining <= 0) return [];

  // Advance overdue occurrences to the first projected run inside the horizon window.
  let guard = 0;
  while (cursor < horizonStart && guard < MAX_OCCURRENCES_PER_SCHEDULE) {
    const next = calculateNextRunTime(cursor, cadence, timezone);
    if (next <= cursor) break;
    cursor = next;
    guard += 1;
  }

  const occurrences = [];
  while (
    cursor < horizonEnd &&
    occurrences.length < maxRemaining &&
    occurrences.length < MAX_OCCURRENCES_PER_SCHEDULE
  ) {
    if (hasValidEndDate && cursor > endDate) break;
    occurrences.push({
      schedule_id: schedule.schedule_id,
      amount: schedule.next_amount,
      scheduled_at: cursor.toISOString(),
      date: cursor,
    });
    const next = calculateNextRunTime(cursor, cadence, timezone);
    if (next <= cursor) break;
    cursor = next;
  }

  return occurrences;
}

async function getReserveBreakdown(campaignId) {
  const [campaign, fees, pendingWithdrawals, schedules, policy] = await Promise.all([
    db.query(
      `SELECT id, raised_amount, target_amount, asset_type, status, deadline,
              wallet_mode, contract_id, created_at
         FROM campaigns
        WHERE id = $1 AND deleted_at IS NULL`,
      [campaignId]
    ),
    db.query(
      `SELECT COALESCE(SUM(platform_fee_amount), 0) AS total_fees
         FROM contributions
        WHERE campaign_id = $1 AND refunded = FALSE`,
      [campaignId]
    ),
    db.query(
      `SELECT COALESCE(SUM(amount), 0) AS pending_amount,
              COUNT(*)::int          AS pending_count
         FROM withdrawal_requests
        WHERE campaign_id = $1
          AND status IN ('pending', 'submitted', 'pending_creator', 'pending_auditor')`,
      [campaignId]
    ),
    db.query(
      `SELECT id, amount, percentage, asset_type, cadence, next_run_at, status,
              end_date, max_occurrences, occurrences_count, timezone
         FROM recurring_payout_schedules
        WHERE campaign_id = $1 AND status = 'active'
        ORDER BY next_run_at ASC`,
      [campaignId]
    ),
    db.query(
      `SELECT min_hold_days, max_single_withdrawal_pct,
              withdrawal_cooldown_hours, require_auditor_for_above
         FROM treasury_policies
        WHERE campaign_id = $1`,
      [campaignId]
    ),
  ]);

  if (!campaign.rows.length) return null;
  const c = campaign.rows[0];

  const raised = Number(c.raised_amount) || 0;
  const totalFees = Number(fees.rows[0].total_fees) || 0;
  const pendingAmount = Number(pendingWithdrawals.rows[0].pending_amount) || 0;
  const p = policy.rows[0] || null;

  let scheduledReserve = 0;
  const scheduleLines = schedules.rows.map(s => {
    let nextAmount = 0;
    if (s.amount !== null && s.amount !== undefined) {
      nextAmount = Number(s.amount);
    } else if (s.percentage !== null && s.percentage !== undefined) {
      nextAmount = (raised * Number(s.percentage)) / 100;
    }
    scheduledReserve += nextAmount;
    return {
      schedule_id: s.id,
      cadence: s.cadence,
      next_run_at: s.next_run_at,
      end_date: s.end_date ?? null,
      max_occurrences: s.max_occurrences ?? null,
      occurrences_count: s.occurrences_count ?? 0,
      timezone: s.timezone || 'UTC',
      next_amount: Number(nextAmount.toFixed(7)),
    };
  });

  const rawReserve = totalFees + pendingAmount + scheduledReserve;
  const reserve = Math.min(rawReserve, raised);

  const constraints = {
    min_hold_days: p?.min_hold_days ?? 0,
    max_single_withdrawal_pct: p?.max_single_withdrawal_pct ?? 100,
    withdrawal_cooldown_hours: p?.withdrawal_cooldown_hours ?? 0,
    require_auditor_for_above: p ? Number(p.require_auditor_for_above) : 0,
    wallet_mode: c.wallet_mode || 'standard',
    contract_id: c.contract_id || null,
  };

  return {
    campaign_id: c.id,
    asset_type: c.asset_type,
    status: c.status,
    deadline: c.deadline,
    balance: Number(raised.toFixed(7)),
    reserve: Number(reserve.toFixed(7)),
    available: Number(Math.max(0, raised - reserve).toFixed(7)),
    breakdown: {
      platform_fees: Number(totalFees.toFixed(7)),
      pending_withdrawals: Number(pendingAmount.toFixed(7)),
      scheduled_payouts: Number(scheduledReserve.toFixed(7)),
      unallocated_reserve: Number(Math.max(0, reserve - rawReserve).toFixed(7)),
    },
    scheduled_payouts: scheduleLines,
    constraints,
    generated_at: new Date().toISOString(),
  };
}

async function getPayoutForecast(campaignId, { horizonMonths = 6, now = null } = {}) {
  const cacheKey = `forecast:${campaignId}:${horizonMonths}`;
  const compute = async () => {
    const breakdown = await getReserveBreakdown(campaignId);
    if (!breakdown) return null;

    const schedules = breakdown.scheduled_payouts
      .map(s => ({ ...s, months: normalizeCadence(s.cadence) }))
      .filter(s => s.months !== null && s.next_amount > 0);

    const anchor = now ? new Date(now) : new Date();
    const startYear = anchor.getUTCFullYear();
    const startMonth = anchor.getUTCMonth();

    const horizonStart = new Date(Date.UTC(startYear, startMonth, 1, 0, 0, 0, 0));
    const horizonEnd = new Date(Date.UTC(startYear, startMonth + horizonMonths, 1, 0, 0, 0, 0));

    const buckets = Array.from({ length: horizonMonths }, () => []);
    for (const s of schedules) {
      const occurrences = projectScheduleOccurrences(s, horizonStart, horizonEnd);
      for (const occ of occurrences) {
        const bucketIdx =
          (occ.date.getUTCFullYear() - startYear) * 12 + (occ.date.getUTCMonth() - startMonth);
        if (bucketIdx >= 0 && bucketIdx < horizonMonths) {
          buckets[bucketIdx].push(occ);
        }
      }
    }

    let balance = breakdown.balance;
    const months = [];

    for (let i = 0; i < horizonMonths; i++) {
      const monthStart = new Date(Date.UTC(startYear, startMonth + i, 1, 0, 0, 0, 0));
      const monthOccurrences = buckets[i].sort((a, b) => a.date - b.date);

      let scheduledThisMonth = 0;
      const payouts = [];

      for (const occ of monthOccurrences) {
        let amount = occ.amount;
        if (amount > balance) amount = balance;
        if (amount <= 0) continue;

        scheduledThisMonth += amount;
        balance -= amount;
        payouts.push({
          schedule_id: occ.schedule_id,
          amount: Number(amount.toFixed(7)),
          scheduled_at: occ.scheduled_at,
        });
      }

      months.push({
        month: monthStart.toISOString().slice(0, 7),
        projected_payout: Number(scheduledThisMonth.toFixed(7)),
        projected_balance_after: Number(Math.max(0, balance).toFixed(7)),
        payouts,
      });
    }

    const totalForecast = months.reduce((sum, m) => sum + m.projected_payout, 0);

    return {
      campaign_id: breakdown.campaign_id,
      asset_type: breakdown.asset_type,
      horizon_months: horizonMonths,
      opening_balance: breakdown.balance,
      reserve_today: breakdown.reserve,
      available_today: breakdown.available,
      projected_total_payout: Number(totalForecast.toFixed(7)),
      months,
      reserve_breakdown: breakdown.breakdown,
      constraints: breakdown.constraints,
      generated_at: new Date().toISOString(),
    };
  };

  if (now) return compute();
  return forecastCache.wrap(cacheKey, compute);
}

module.exports = {
  getReserveBreakdown,
  getPayoutForecast,
  normalizeCadence,
  CADENCE_MONTHS,
};
