'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  OPENROUTER_POLISH_MODEL,
  RETRY_DELAYS_MS,
  SUMMARY_FILE_NAME,
  SUMMARY_KEY_FILE_NAME,
  createSubscriptionSummaryService,
  resolveOpenRouterKey
} = require('../../src/electron/subscriptionSummaryService');

function okProvider(provider, windows = []) {
  return { provider, status: 'ok', windows };
}

function sampleStats() {
  return {
    limits: {
      providers: [
        okProvider('antigravity', [
          { kind: 'session', remainingPercent: 100 },
          { kind: 'weekly', remainingPercent: 98.645 }
        ]),
        okProvider('codex', [
          { kind: 'session', remainingPercent: 95 },
          { kind: 'weekly', remainingPercent: 22 }
        ]),
        okProvider('opencode', []),
        okProvider('workbuddy', [{ kind: 'balance', remainingPercent: 99.529 }])
      ]
    },
    periods: {
      month: {
        modelThroughput: {
          'gemini-4-hydrogen-tiered-high': { timedOutputTokens: 9200, timedDurationMs: 100000 }
        }
      }
    }
  };
}

function makeHarness(t, {
  apiKey = '',
  fetch,
  nowRef,
  retryDelaysMs,
  realClock = false,
  dir: providedDir,
  settings: providedSettings,
  calls: providedCalls,
  states: providedStates
} = {}) {
  const dir = providedDir || fs.mkdtempSync(path.join(os.tmpdir(), 'tm-summary-'));
  if (!providedDir) t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = nowRef || { value: new Date('2026-12-21T12:00:00+08:00') };
  const settings = providedSettings || {
    limitProviders: 'antigravity,codex,opencode,workbuddy',
    openrouterApiKey: apiKey
  };
  const calls = providedCalls || [];
  const states = providedStates || [];
  const service = createSubscriptionSummaryService({
    getSettings: () => settings,
    getSubscriptions: () => [],
    getStats: () => sampleStats(),
    getUserDataPath: () => dir,
    now: realClock ? () => new Date() : () => new Date(clock.value.getTime()),
    env: {},
    fetch: async (url, init) => {
      calls.push({ url, init, body: JSON.parse(init.body) });
      if (fetch) return fetch(url, init, calls.length);
      const requested = JSON.parse(init.body).messages[1].content;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          model: OPENROUTER_POLISH_MODEL,
          choices: [{ message: { content: JSON.stringify({ sentences: JSON.parse(requested).sentences }) } }]
        })
      };
    },
    timeoutMs: 2000,
    initialDelayMs: 60_000,
    dailyCheckMs: 60_000,
    notifyDebounceMs: 10,
    retryDelaysMs,
    onState: (state) => states.push(state),
    logger: { warn() {} }
  });
  t.after(() => service.stop());
  const spawn = ({ fetch: nextFetch = fetch } = {}) => makeHarness(t, {
    apiKey: settings.openrouterApiKey,
    fetch: nextFetch,
    nowRef: clock,
    retryDelaysMs,
    realClock,
    dir,
    settings,
    calls,
    states
  });
  return { dir, clock, settings, calls, states, service, spawn };
}

function serverErrorResponse() {
  return { ok: false, status: 503, text: async () => 'upstream unavailable' };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('without an OpenRouter key the service returns the local rules result and never calls the network', async (t) => {
  const harness = makeHarness(t, { apiKey: '' });
  const state = harness.service.getState();
  assert.equal(state.source, 'local');
  assert.equal(state.aiStatus, 'noCredential');
  assert.equal(state.aiRetryCount, 0);
  assert.equal(state.aiNextRetryAt, null);
  assert.equal(state.hasOpenRouterCredential, false);
  assert.equal(state.items.find((item) => item.key === 'fastest').modelName, 'Gemini 4 Hydrogen');
  assert.equal(state.items.find((item) => item.key === 'richestRemaining').modelName, 'Tencent Hy4');
  const refreshed = await harness.service.refresh({ manual: true });
  assert.equal(refreshed.source, 'local');
  assert.equal(refreshed.aiStatus, 'noCredential');
  assert.equal(harness.calls.length, 0);
  assert.equal(harness.service.needsAutoRefresh(), false);
});

test('with a key, ensureDaily polishes via openrouter/free once and persists the daily copy', async (t) => {
  const harness = makeHarness(t, { apiKey: 'sk-or-secret-test' });
  const before = harness.service.getState();
  assert.equal(before.aiStatus, 'pending');
  assert.equal(before.hasOpenRouterCredential, true);

  const first = await harness.service.ensureDaily();
  assert.equal(first.source, 'openrouter');
  assert.equal(first.aiStatus, 'ok');
  assert.equal(first.aiRetryCount, 0);
  assert.equal(first.aiNextRetryAt, null);
  assert.equal(first.copyModel, OPENROUTER_POLISH_MODEL);
  assert.equal(harness.calls.length, 1);
  assert.equal(harness.calls[0].url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(harness.calls[0].body.model, 'openrouter/free');
  assert.ok(harness.calls[0].body.max_tokens >= 4096);
  assert.equal(harness.calls[0].init.headers.Authorization, 'Bearer sk-or-secret-test');
  assert.ok(first.sentences.every((sentence) => sentence.startsWith('目前你的订阅中 ')));

  const saved = JSON.parse(fs.readFileSync(path.join(harness.dir, SUMMARY_FILE_NAME), 'utf8'));
  assert.equal(saved.copy.signature, first.signature);
  assert.equal(saved.attempt.status, 'ok');
  assert.equal(JSON.stringify(saved).includes('sk-or-secret-test'), false);

  // Same local signature/day: no second network call.
  const second = await harness.service.ensureDaily();
  assert.equal(harness.calls.length, 1);
  assert.equal(second.signature, first.signature);

  // A new calendar day is a new daily attempt.
  harness.clock.value = new Date('2026-12-22T09:00:00+08:00');
  const nextDay = await harness.service.ensureDaily();
  assert.equal(harness.calls.length, 2);
  assert.equal(nextDay.dateKey, '2026-12-22');
  assert.equal(nextDay.source, 'openrouter');
});

test('the default retry delays are 3min, 10min, 30min, 1h and 2h', () => {
  assert.deepEqual([...RETRY_DELAYS_MS], [
    3 * 60 * 1000,
    10 * 60 * 1000,
    30 * 60 * 1000,
    60 * 60 * 1000,
    120 * 60 * 1000
  ]);
});

test('a failed or invalid polish keeps the local conclusion and retries at 3m, 10m, 30m, 1h and 2h', async (t) => {
  let calls = 0;
  const harness = makeHarness(t, {
    apiKey: 'sk-or-secret-test',
    fetch: async () => {
      calls += 1;
      return serverErrorResponse();
    }
  });
  const startedAt = harness.clock.value.getTime();
  const failed = await harness.service.ensureDaily();
  assert.equal(failed.source, 'local');
  assert.equal(failed.aiStatus, 'failed');
  assert.equal(failed.aiRetryCount, 1);
  assert.equal(failed.aiNextRetryAt, new Date(startedAt + 3 * 60 * 1000).toISOString());
  assert.equal(failed.items.find((item) => item.key === 'fastest').modelName, 'Gemini 4 Hydrogen');
  assert.equal(harness.service.needsAutoRefresh(), false);
  assert.equal(calls, 1);

  let failedAt = startedAt;
  for (let index = 0; index < RETRY_DELAYS_MS.length; index += 1) {
    // A check before the due time stays quiet.
    harness.clock.value = new Date(failedAt + RETRY_DELAYS_MS[index] - 1);
    assert.equal(harness.service.needsAutoRefresh(), false);
    await harness.service.ensureDaily();
    assert.equal(calls, index + 1);

    const dueAt = failedAt + RETRY_DELAYS_MS[index];
    harness.clock.value = new Date(dueAt);
    assert.equal(harness.service.needsAutoRefresh(), true);
    const state = await harness.service.ensureDaily();
    assert.equal(calls, index + 2);
    assert.equal(state.source, 'local');
    assert.equal(state.aiStatus, 'failed');
    if (index < RETRY_DELAYS_MS.length - 1) {
      assert.equal(state.aiRetryCount, index + 2);
      assert.equal(state.aiNextRetryAt, new Date(dueAt + RETRY_DELAYS_MS[index + 1]).toISOString());
    } else {
      assert.equal(state.aiRetryCount, 5);
      assert.equal(state.aiNextRetryAt, null);
      assert.equal(harness.service.needsAutoRefresh(), false);
    }
    failedAt = dueAt;
  }

  // The fifth automatic retry is the last one for this day/signature.
  harness.clock.value = new Date(failedAt + 30 * 60 * 1000);
  assert.equal(harness.service.needsAutoRefresh(), false);
  const afterExhaustion = await harness.service.ensureDaily();
  assert.equal(calls, 6);
  assert.equal(afterExhaustion.aiRetryCount, 5);
  assert.equal(afterExhaustion.aiNextRetryAt, null);

  const saved = JSON.parse(fs.readFileSync(path.join(harness.dir, SUMMARY_FILE_NAME), 'utf8'));
  assert.equal(saved.attempt.status, 'failed');
  assert.equal(saved.attempt.retryCount, 5);
  assert.equal(saved.attempt.nextRetryAt, '');
  assert.equal(JSON.stringify(saved).includes('sk-or-secret-test'), false);

  // A later explicit manual refresh gets a fresh retry budget if it fails.
  const manual = await harness.service.refresh({ manual: true });
  assert.equal(calls, 7);
  assert.equal(manual.aiStatus, 'failed');
  assert.equal(manual.aiRetryCount, 1);
  assert.equal(manual.aiNextRetryAt, new Date(harness.clock.value.getTime() + 3 * 60 * 1000).toISOString());
});

test('an invalid polish reply is retried once immediately, then follows the retry schedule', async (t) => {
  const harness = makeHarness(t, {
    apiKey: 'sk-or-secret-test',
    fetch: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: '无法给出结果' } }]
      })
    })
  });
  const startedAt = harness.clock.value.getTime();
  const failed = await harness.service.ensureDaily();
  // The free router gets one immediate second call for an invalid reply.
  assert.equal(harness.calls.length, 2);
  assert.equal(failed.source, 'local');
  assert.equal(failed.aiStatus, 'failed');
  assert.match(failed.aiError, /validation|unexpected_model_name/);
  assert.equal(failed.items.find((item) => item.key === 'fastest').modelName, 'Gemini 4 Hydrogen');
  assert.equal(failed.aiRetryCount, 1);
  assert.equal(failed.aiNextRetryAt, new Date(startedAt + RETRY_DELAYS_MS[0]).toISOString());
  assert.equal(harness.service.needsAutoRefresh(), false);
});

test('a successful scheduled retry stops the retry plan and restores the AI copy', async (t) => {
  const harness = makeHarness(t, {
    apiKey: 'sk-or-secret-test',
    fetch: async (url, init, callNumber) => {
      if (callNumber <= 2) return serverErrorResponse();
      const requested = JSON.parse(init.body).messages[1].content;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          model: 'liquid/lfm-3-1.7b:free',
          choices: [{ message: { content: JSON.stringify({ sentences: JSON.parse(requested).sentences }) } }]
        })
      };
    }
  });
  const startedAt = harness.clock.value.getTime();
  await harness.service.ensureDaily();
  assert.equal(harness.calls.length, 1);

  harness.clock.value = new Date(startedAt + RETRY_DELAYS_MS[0]);
  const secondFailure = await harness.service.ensureDaily();
  assert.equal(harness.calls.length, 2);
  assert.equal(secondFailure.aiRetryCount, 2);
  const secondDueAt = startedAt + RETRY_DELAYS_MS[0] + RETRY_DELAYS_MS[1];
  assert.equal(secondFailure.aiNextRetryAt, new Date(secondDueAt).toISOString());

  harness.clock.value = new Date(secondDueAt);
  const success = await harness.service.ensureDaily();
  assert.equal(harness.calls.length, 3);
  assert.equal(success.source, 'openrouter');
  assert.equal(success.aiStatus, 'ok');
  assert.equal(success.aiRetryCount, 0);
  assert.equal(success.aiNextRetryAt, null);
  assert.equal(harness.service.needsAutoRefresh(), false);

  const saved = JSON.parse(fs.readFileSync(path.join(harness.dir, SUMMARY_FILE_NAME), 'utf8'));
  assert.equal(saved.attempt.status, 'ok');
  assert.equal(saved.attempt.retryCount, 0);
  assert.equal(saved.attempt.nextRetryAt, '');

  harness.clock.value = new Date(secondDueAt + 3 * 60 * 60 * 1000);
  await harness.service.ensureDaily();
  assert.equal(harness.calls.length, 3);
});

test('a pending retry survives a restart and is due at its persisted time', async (t) => {
  const harness = makeHarness(t, {
    apiKey: 'sk-or-secret-test',
    fetch: async () => serverErrorResponse()
  });
  const startedAt = harness.clock.value.getTime();
  const first = await harness.service.ensureDaily();
  const dueAt = startedAt + RETRY_DELAYS_MS[0];
  assert.equal(first.aiNextRetryAt, new Date(dueAt).toISOString());
  harness.service.stop();

  const restarted = harness.spawn();
  const restored = restarted.service.getState();
  assert.equal(restored.aiStatus, 'failed');
  assert.equal(restored.aiRetryCount, 1);
  assert.equal(restored.aiNextRetryAt, new Date(dueAt).toISOString());

  harness.clock.value = new Date(dueAt - 1);
  await restarted.service.ensureDaily();
  assert.equal(harness.calls.length, 1);

  harness.clock.value = new Date(dueAt);
  assert.equal(restarted.service.needsAutoRefresh(), true);
  const retried = await restarted.service.ensureDaily();
  assert.equal(harness.calls.length, 2);
  assert.equal(retried.aiStatus, 'failed');
  assert.equal(retried.aiRetryCount, 2);
  assert.equal(retried.aiNextRetryAt, new Date(dueAt + RETRY_DELAYS_MS[1]).toISOString());
});

test('manual refresh before the scheduled retry succeeds and clears the plan', async (t) => {
  const harness = makeHarness(t, {
    apiKey: 'sk-or-secret-test',
    fetch: async (url, init, callNumber) => {
      if (callNumber === 1) return serverErrorResponse();
      const requested = JSON.parse(init.body).messages[1].content;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          model: OPENROUTER_POLISH_MODEL,
          choices: [{ message: { content: JSON.stringify({ sentences: JSON.parse(requested).sentences }) } }]
        })
      };
    }
  });
  const startedAt = harness.clock.value.getTime();
  await harness.service.ensureDaily();
  assert.equal(harness.calls.length, 1);

  harness.clock.value = new Date(startedAt + 60 * 1000);
  assert.equal(harness.service.needsAutoRefresh(), false);
  const manual = await harness.service.refresh({ manual: true });
  assert.equal(harness.calls.length, 2);
  assert.equal(manual.source, 'openrouter');
  assert.equal(manual.aiStatus, 'ok');
  assert.equal(manual.aiRetryCount, 0);
  assert.equal(manual.aiNextRetryAt, null);
  assert.equal(harness.service.needsAutoRefresh(), false);

  harness.clock.value = new Date(startedAt + RETRY_DELAYS_MS[0] + RETRY_DELAYS_MS[1]);
  await harness.service.ensureDaily();
  assert.equal(harness.calls.length, 2);
});

test('the service arms an exact timer for the next scheduled retry', async (t) => {
  let calls = 0;
  const harness = makeHarness(t, {
    apiKey: 'sk-or-secret-test',
    realClock: true,
    retryDelaysMs: [25, 25, 25, 25, 25],
    fetch: async () => {
      calls += 1;
      return serverErrorResponse();
    }
  });
  harness.service.start();
  const first = await harness.service.ensureDaily();
  assert.equal(first.aiStatus, 'failed');
  assert.equal(calls, 1);

  const deadline = Date.now() + 1500;
  while (calls < 6 && Date.now() < deadline) await sleep(10);
  assert.equal(calls, 6);
  await sleep(80);
  assert.equal(calls, 6);
  const exhausted = harness.service.getState();
  assert.equal(exhausted.aiRetryCount, 5);
  assert.equal(exhausted.aiNextRetryAt, null);
  assert.equal(harness.service.needsAutoRefresh(), false);
});

test('a network error is reported safely without leaking the API key', async (t) => {
  const harness = makeHarness(t, {
    apiKey: 'sk-or-secret-test',
    fetch: async () => ({
      ok: false,
      status: 401,
      text: async () => 'bad key sk-or-secret-test'
    })
  });
  const state = await harness.service.ensureDaily();
  assert.equal(state.source, 'local');
  assert.equal(state.aiStatus, 'failed');
  assert.match(state.aiError, /OpenRouter request failed \(401\)/);
  assert.equal(state.aiError.includes('sk-or-secret-test'), false);
  assert.match(state.aiError, /\[redacted\]/);
});

test('removing the key falls back to local instead of showing a stale AI copy', async (t) => {
  const harness = makeHarness(t, { apiKey: 'sk-or-secret-test' });
  const withCopy = await harness.service.ensureDaily();
  assert.equal(withCopy.source, 'openrouter');
  harness.settings.openrouterApiKey = '';
  const local = harness.service.getState();
  assert.equal(local.source, 'local');
  assert.equal(local.aiStatus, 'noCredential');
  assert.equal(local.hasOpenRouterCredential, false);
  assert.equal(local.sentences[0], '目前你的订阅中 最快的模型是Gemini 4 Hydrogen');
});

test('resolveOpenRouterKey honors explicit settings, profiles, and environment variables', () => {
  assert.equal(resolveOpenRouterKey({ openrouterApiKey: 'direct' }, {}), 'direct');
  assert.equal(resolveOpenRouterKey({ openrouterProfiles: { work: { apiKey: 'profile' } } }, {}), 'profile');
  assert.equal(resolveOpenRouterKey({ openrouterProfiles: { work: { apiKey: 'profile', enabled: false } } }, {}), '');
  assert.equal(resolveOpenRouterKey({}, { OPENROUTER_API_KEY: 'env-key' }), 'env-key');
  assert.equal(resolveOpenRouterKey({}, { TOKEN_MONITOR_OPENROUTER_API_KEY: 'tm-key', OPENROUTER_API_KEY: 'env-key' }), 'tm-key');
});

test('a summary-only key file powers polish without enabling OpenRouter as a provider', async (t) => {
  const harness = makeHarness(t, { apiKey: '' });
  fs.writeFileSync(path.join(harness.dir, SUMMARY_KEY_FILE_NAME), JSON.stringify({ openrouterApiKey: 'sk-or-file-only' }), { mode: 0o600 });
  const before = harness.service.getState();
  assert.equal(before.hasOpenRouterCredential, true);
  assert.equal(before.providers.includes('openrouter'), false);
  assert.equal(JSON.stringify(before).includes('sk-or-file-only'), false);
  const state = await harness.service.ensureDaily();
  assert.equal(state.source, 'openrouter');
  assert.equal(harness.calls.length, 1);
  assert.equal(harness.calls[0].init.headers.Authorization, 'Bearer sk-or-file-only');
  const saved = fs.readFileSync(path.join(harness.dir, SUMMARY_FILE_NAME), 'utf8');
  assert.equal(saved.includes('sk-or-file-only'), false);
});
