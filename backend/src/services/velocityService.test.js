const test = require('node:test');
const assert = require('node:assert/strict');
const proxyquire = require('proxyquire').noCallThru();

function buildService(queryImpl) {
  const calls = [];
  const wrapped = async (text, params) => {
    calls.push({ text, params });
    return queryImpl(text, params);
  };
  return {
    service: proxyquire('./velocityService', {
      '../config/database': { query: wrapped },
    }),
    calls,
  };
}

test('getCampaignVelocity computes hourly/daily/weekly velocity from recent contributions', async () => {
  const now = Date.now();
  const recent = new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString(); // 2 days ago
  const { service, calls } = buildService(async text => {
    if (text.includes('FROM contributions')) {
      assert.match(text, /created_at >= NOW\(\) - INTERVAL '30 days'/);
    }
    if (text.includes('FROM campaigns c WHERE c.id')) {
      return {
        rows: [
          {
            id: 'c1',
            category: 'medical',
            target_amount: '1000',
            raised_amount: '150',
            deadline: null,
            velocity_alert_threshold: 10,
          },
        ],
      };
    }
    if (text.includes('FROM contributions')) {
      return { rows: [{ amount: '140', created_at: recent }] };
    }
    if (text.includes('cat_stats')) {
      return { rows: [{ category_avg_weekly: '70' }] };
    }
    return { rows: [] };
  });

  const result = await service.getCampaignVelocity('c1');

  assert.equal(calls.length, 3);
  assert.equal(result.velocity.amount_per_week, 140);
  assert.equal(result.velocity.amount_per_day, Math.round((140 / 7) * 100) / 100);
  assert.equal(result.category_comparison.category, 'medical');
  assert.equal(result.category_comparison.category_avg_weekly, 70);
  assert.equal(result.alerts.threshold, 10);
  assert.equal(result.trends.view_7d.length, 7);
  assert.equal(result.trends.view_30d.length, 30);
});

test('getCampaignVelocity throws when the campaign does not exist', async () => {
  const { service } = buildService(async () => ({ rows: [] }));
  await assert.rejects(() => service.getCampaignVelocity('missing'), /Campaign not found/);
});

test('updateCampaignVelocityAlertThreshold updates the column and returns the new threshold', async () => {
  const { service, calls } = buildService(async () => ({ rows: [] }));

  const result = await service.updateCampaignVelocityAlertThreshold('c1', 500);

  assert.deepEqual(result, { success: true, threshold: 500 });
  assert.equal(calls.length, 1);
  assert.match(calls[0].text, /UPDATE campaigns SET velocity_alert_threshold/);
  assert.deepEqual(calls[0].params, [500, 'c1']);
});

test('buildDailyTrend uses UTC day boundaries consistently across midnight in a non-UTC timezone', () => {
  const { execFileSync } = require('node:child_process');
  const script = `
    const assert = require('node:assert/strict');
    const proxyquire = require('proxyquire').noCallThru();
    const { buildDailyTrend } = proxyquire('./src/services/velocityService', {
      '../config/database': { query: async () => ({ rows: [] }) },
    });
    const nowMs = Date.parse('2026-06-15T12:00:00.000Z');
    const txRows = [
      { amount: '25', created_at: '2026-06-14T23:59:59.999Z' },
      { amount: '50', created_at: '2026-06-15T00:00:00.000Z' },
    ];
    const trend7 = buildDailyTrend(txRows, 7, nowMs);
    assert.equal(trend7.length, 7);
    assert.deepEqual(trend7.at(-2), { date: '2026-06-14', amount: 25 });
    assert.deepEqual(trend7.at(-1), { date: '2026-06-15', amount: 50 });
  `;
  execFileSync(process.execPath, ['-e', script], {
    cwd: require('node:path').resolve(__dirname, '../..'),
    env: { ...process.env, TZ: 'America/New_York' },
  });
});

test('buildDailyTrend produces exactly 7 and 30 unique chronological buckets across a DST boundary', () => {
  const { execFileSync } = require('node:child_process');
  const script = `
    const assert = require('node:assert/strict');
    const proxyquire = require('proxyquire').noCallThru();
    const { buildDailyTrend } = proxyquire('./src/services/velocityService', {
      '../config/database': { query: async () => ({ rows: [] }) },
    });
    // US spring-forward DST transition occurs on 2026-03-08.
    const nowMs = Date.parse('2026-03-10T05:00:00.000Z');
    const txRows = [
      { amount: '10', created_at: '2026-03-07T23:30:00.000Z' },
      { amount: '20', created_at: '2026-03-08T00:30:00.000Z' },
      { amount: '30', created_at: '2026-03-08T23:59:59.000Z' },
      { amount: '40', created_at: '2026-03-09T00:00:00.000Z' },
    ];
    const trend7 = buildDailyTrend(txRows, 7, nowMs);
    const trend30 = buildDailyTrend(txRows, 30, nowMs);

    assert.equal(trend7.length, 7);
    assert.equal(trend30.length, 30);
    assert.equal(new Set(trend7.map(b => b.date)).size, 7);
    assert.equal(new Set(trend30.map(b => b.date)).size, 30);

    for (let i = 1; i < trend30.length; i++) {
      assert.ok(trend30[i].date > trend30[i - 1].date);
    }

    const byDate = Object.fromEntries(trend7.map(b => [b.date, b.amount]));
    assert.equal(byDate['2026-03-07'], 10);
    assert.equal(byDate['2026-03-08'], 50);
    assert.equal(byDate['2026-03-09'], 40);
  `;
  execFileSync(process.execPath, ['-e', script], {
    cwd: require('node:path').resolve(__dirname, '../..'),
    env: { ...process.env, TZ: 'America/New_York' },
  });
});
