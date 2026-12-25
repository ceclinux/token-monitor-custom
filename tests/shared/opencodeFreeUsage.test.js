'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  FREE_LIMIT_URL,
  USAGE_EXPORT_URL,
  normalizeStoppedAt,
  summarizeRows,
  buildFreeUsageWindows,
  fetchFreeUsage
} = require('../../src/shared/providers/opencode/freeUsage');
const { normalizeLimitProvider, normalizeLimitWindow } = require('../../src/shared/limits/core');
const { fetchOpenCodeLimits } = require('../../src/shared/providers/opencode/limits');
const { homeLimitAccounts } = require('../../src/electron/renderer/homeOverview');
const { limitWindowText } = require('../../src/shared/limits/windowText');

const CSV = [
  'day,user_type,user_id,user_name,provider,model,requests,input_tokens,output_tokens,cache_read_tokens,cache_write_5m_tokens,cache_write_1h_tokens,cost_micro_cents,cost_usd',
  '2026-12-25,member,acc_1,me@example.com,opencode,deepseek-v4.1-flash-free,10,1000,200,3000,0,0,0,0.00',
  '2026-12-25,member,acc_1,me@example.com,opencode,another-free,2,100,20,30,0,0,0,0.00',
  '2026-12-24,member,acc_1,me@example.com,opencode,deepseek-v4.1-flash-free,5,500,100,1500,0,0,0,0.00',
  '2026-12-20,member,acc_1,me@example.com,opencode,deepseek-v4.1-flash-free,1,100,10,0,0,0,0,0.00'
].join('\n');

const NOW = Date.UTC(2026, 11, 25, 14, 30, 0);

test('OpenCode Free export summarizes today by model and the daily totals', () => {
  const summary = summarizeRows(CSV, NOW);
  assert.equal(summary.today.requests, 12);
  assert.equal(summary.today.tokens, 1000 + 200 + 3000 + 100 + 20 + 30);
  assert.deepEqual(summary.today.models.map((row) => row.model), [
    'opencode/deepseek-v4.1-flash-free',
    'opencode/another-free'
  ]);
  assert.deepEqual(summary.today.models[0], {
    model: 'opencode/deepseek-v4.1-flash-free',
    requests: 10,
    tokens: 4200
  });
  assert.deepEqual(summary.daily, [
    { day: '2026-12-20', requests: 1, tokens: 110 },
    { day: '2026-12-24', requests: 5, tokens: 2100 },
    { day: '2026-12-25', requests: 12, tokens: 4350 }
  ]);
  assert.equal(summary.sevenDay.requests, 18);
});

test('OpenCode Free windows carry today models and the free-limit cut-off', () => {
  const summary = summarizeRows(CSV, NOW);
  const stoppedSeconds = Date.UTC(2026, 11, 25, 10, 5, 45) / 1000;
  const [window] = buildFreeUsageWindows(summary, NOW, { stoppedAt: stoppedSeconds });
  assert.equal(window.label, 'Free usage');
  assert.equal(window.showMeter, false);
  assert.equal(window.resetsAt, '2026-12-26T00:00:00.000Z');
  assert.equal(window.modelUsage.length, 2);
  assert.equal(window.dailyUsage.length, 3);
  assert.equal(window.freeLimitReached, true);
  assert.equal(window.freeLimitReachedAt, normalizeStoppedAt(stoppedSeconds));

  const [clear] = buildFreeUsageWindows(summary, NOW, { stoppedAt: null });
  assert.equal('freeLimitReached' in clear, false);
  assert.equal('freeLimitReachedAt' in clear, false);
  assert.equal(clear.modelUsage.length, 2);
});

test('normalizeStoppedAt accepts ISO, seconds and milliseconds', () => {
  assert.equal(normalizeStoppedAt(null), '');
  assert.equal(normalizeStoppedAt('2026-12-25T10:15:00.000Z'), '2026-12-25T10:15:00.000Z');
  const stoppedSeconds = Date.UTC(2026, 11, 25, 10, 5, 45) / 1000;
  assert.equal(normalizeStoppedAt(stoppedSeconds), '2026-12-25T10:05:45.000Z');
  assert.equal(normalizeStoppedAt(stoppedSeconds * 1000), '2026-12-25T10:05:45.000Z');
});

test('fetchFreeUsage reads both the usage export and the free-limit drawer', async () => {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    if (url === FREE_LIMIT_URL) {
      return { status: 200, json: async () => ({ stoppedAt: '2026-12-25T10:05:45.000Z' }) };
    }
    return { status: 200, text: async () => CSV };
  };
  const result = await fetchFreeUsage({ access: 'token', identity: 'acct' }, { now: () => NOW, fetch });
  assert.equal(result.status, 'ok');
  assert.equal(result.stoppedAt, '2026-12-25T10:05:45.000Z');
  assert.equal(result.windows[0].freeLimitReached, true);
  assert.equal(result.windows[0].freeLimitReachedAt, '2026-12-25T10:05:45.000Z');
  assert.deepEqual(calls.map((call) => call.url).sort(), [`${USAGE_EXPORT_URL}?range=7d`, FREE_LIMIT_URL].sort());
  for (const call of calls) {
    assert.equal(call.init.headers.Authorization, 'Bearer token');
  }
});

test('a failing free-limit request does not hide the usage export', async () => {
  const result = await fetchFreeUsage({ access: 'token' }, {
    now: () => NOW,
    fetch: async (url) => url === FREE_LIMIT_URL
      ? { status: 500, json: async () => ({}) }
      : { status: 200, text: async () => CSV }
  });
  assert.equal(result.status, 'ok');
  assert.equal(result.windows[0].freeLimitReached, undefined);
  assert.equal(result.windows[0].modelUsage.length, 2);
});

test('limit normalization preserves model usage and the free-limit marker', () => {
  const window = normalizeLimitWindow({
    kind: 'daily',
    label: 'Free usage',
    used: 4200,
    showMeter: false,
    modelUsage: [
      { model: 'opencode/deepseek-v4.1-flash-free', requests: 10, tokens: 4200 },
      { model: '', requests: 1, tokens: 1 },
      { model: 'bad', requests: 'nope', tokens: -5 }
    ],
    dailyUsage: [
      { day: '2026-12-25', requests: 12, tokens: 4350 },
      { day: 'nonsense', requests: 1, tokens: 1 }
    ],
    freeLimitReached: true,
    freeLimitReachedAt: '2026-12-25T10:05:45.000Z'
  });
  assert.deepEqual(window.modelUsage, [
    { model: 'opencode/deepseek-v4.1-flash-free', requests: 10, tokens: 4200 },
    { model: 'bad', requests: 0, tokens: 0 }
  ]);
  assert.deepEqual(window.dailyUsage, [
    { day: '2026-12-25', requests: 12, tokens: 4350 }
  ]);
  assert.equal(window.freeLimitReached, true);
  assert.equal(window.freeLimitReachedAt, '2026-12-25T10:05:45.000Z');

  const provider = normalizeLimitProvider({
    provider: 'opencode',
    status: 'ok',
    windows: [{
      kind: 'daily', label: 'Free usage', used: 100, showMeter: false,
      modelUsage: [{ model: 'm', requests: 1, tokens: 100 }],
      freeLimitReached: true
    }]
  });
  assert.equal(provider.windows[0].modelUsage[0].model, 'm');
  assert.equal(provider.windows[0].freeLimitReached, true);
});

test('OpenCode free collector windows keep bounds through normalization', async () => {
  const provider = await fetchOpenCodeLimits({}, {
    now: () => NOW,
    env: {},
    opencodeCollectGo: () => ({ status: 'notConfigured', windows: [] }),
    opencodeCollectGoApi: async () => ({ status: 'notConfigured', windows: [] }),
    opencodeReadGoApiKey: () => 'ambient-key',
    opencodeReadConsoleOAuth: () => ({ access: 'token', identity: 'acct' }),
    opencodeFetchFreeUsage: async () => ({
      status: 'ok',
      identity: 'acct',
      windows: [{
        kind: 'daily',
        label: 'Free usage',
        used: 4200,
        showMeter: false,
        windowMinutes: 1440,
        resetsAt: '2026-12-26T00:00:00.000Z',
        resetDescription: 'Today · 12 requests · 7d 7K tokens',
        modelUsage: [{ model: 'opencode/deepseek-v4.1-flash-free', requests: 10, tokens: 4200 }],
        dailyUsage: [{ day: '2026-12-25', requests: 12, tokens: 4350 }],
        freeLimitReached: true,
        freeLimitReachedAt: '2026-12-25T10:05:45.000Z'
      }]
    })
  });
  const rows = Array.isArray(provider) ? provider : [provider];
  const free = rows[0].windows.find((window) => window.productId === 'free');
  assert.ok(free);
  assert.equal(free.modelUsage[0].model, 'opencode/deepseek-v4.1-flash-free');
  assert.equal(free.freeLimitReachedAt, '2026-12-25T10:05:45.000Z');
  assert.equal(limitWindowText(rows[0], free, { formatCompact: (value) => `${value}` }).value, '4200 tokens');

  const [homeRow] = homeLimitAccounts([{ ...rows[0], providerId: rows[0].provider }]);
  const homeFree = homeRow.windows.find((window) => window.kind === 'daily');
  assert.equal(homeFree.modelUsage[0].tokens, 4200);
  assert.equal(homeFree.freeLimitReached, true);
  assert.equal(homeFree.freeLimitReachedAt, '2026-12-25T10:05:45.000Z');
});
