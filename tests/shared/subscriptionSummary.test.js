'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const summary = require('../../src/shared/subscriptionSummary');

function okProvider(provider, windows = []) {
  return { provider, status: 'ok', windows };
}

function fixture({ key = 'sk-or-test', limits = [], subscriptions = [], throughput = {}, settings = {} } = {}) {
  return {
    settings: {
      limitProviders: 'antigravity,codex,opencode,workbuddy',
      ...settings,
      ...(key ? { openrouterApiKey: key } : { openrouterApiKey: '' })
    },
    subscriptions,
    stats: {
      limits: { providers: limits },
      periods: { month: { modelThroughput: throughput } }
    },
    now: new Date('2026-12-21T12:00:00+08:00')
  };
}

function liveLimits() {
  return [
    okProvider('antigravity', [
      { kind: 'session', remainingPercent: 100 },
      { kind: 'weekly', remainingPercent: 98.645 }
    ]),
    okProvider('codex', [
      { kind: 'session', remainingPercent: 95 },
      { kind: 'weekly', remainingPercent: 22 }
    ]),
    okProvider('opencode', []),
    okProvider('workbuddy', [
      { kind: 'balance', remainingPercent: 99.529 }
    ])
  ];
}

test('the six answers come from local rules over active subscriptions and quota data', () => {
  const result = summary.buildSubscriptionSummary(fixture({
    limits: liveLimits(),
    throughput: {
      'gemini-4-hydrogen-tiered-high': { timedOutputTokens: 9200, timedDurationMs: 100000 },
      'deepseek-v4.1-flash-sg': { timedOutputTokens: 18000, timedDurationMs: 100000 }
    }
  }));
  const byKey = Object.fromEntries(result.items.map((item) => [item.key, item]));
  assert.equal(byKey.fastest.modelName, 'Gemini 4 Hydrogen');
  assert.equal(byKey.fastest.sentence, '目前你的订阅中 最快的模型是Gemini 4 Hydrogen');
  assert.equal(byKey.fastest.sourceLabel, 'Google AI Pro');
  assert.equal(byKey.strongestCoding.modelName, 'GPT-6.3 Astra');
  assert.equal(byKey.strongestDesktop.modelName, 'GPT-6.3 Astra');
  assert.equal(byKey.strongestImageGeneration.modelName, 'Nano Banana 3');
  assert.equal(byKey.strongestImageRecognition.modelName, 'Gemini 4 Argon');
  assert.equal(byKey.richestRemaining.modelName, 'Tencent Hy4');
  assert.equal(byKey.richestRemaining.sourceLabel, 'WorkBuddy');
  assert.equal(byKey.richestRemaining.remainingPercent, 99.529);
  assert.deepEqual(result.items.map((item) => item.key), summary.SUMMARY_ITEM_KEYS);
  assert.match(result.signature, /^2026-12-21\|fastest:antigravity:google\/gemini-4-hydrogen\|/);
});

test('active providers include active, cancelling, topup, and ok limit rows but not ended or scheduled', () => {
  const active = summary.activeProviderIds({
    subscriptions: [
      { provider: 'claude', startDate: '2026-01-01', endDate: '2026-12-31' },
      { provider: 'kimi', startDate: '2026-01-01', endDate: '2026-12-31' },
      { provider: 'zai', startDate: '2026-01-01', endDate: '2026-12-31' },
      { provider: 'grok', startDate: '2026-01-01', endDate: '2026-12-20' },
      { provider: 'copilot', startDate: '2027-01-01', endDate: '2027-02-01' }
    ],
    limitRows: [
      okProvider('codex'),
      { provider: 'cursor', status: 'error' }
    ],
    now: new Date('2026-12-21T12:00:00Z')
  });
  assert.deepEqual(active, ['codex', 'claude', 'kimi', 'zai']);
});

test('observed throughput uses output tokens and can never override a clear capability ranking', () => {
  const speeds = summary.observedOutputSpeed({
    'deepseek-v4.1-flash-free': { timedOutputTokens: 1000, timedDurationMs: 1000 },
    'deepseek-v4.1-flash-sg': { timedOutputTokens: 30000, timedDurationMs: 1000 },
    'gpt-6.3-astra': { timedOutputTokens: 999999, timedDurationMs: 1000 }
  });
  assert.equal(summary.normalizeObservedModelId('deepseek-v4.1-flash-sg'), 'deepseek/deepseek-v4.1-flash');
  assert.equal(summary.normalizeObservedModelId('gemini-4-hydrogen-tiered-high'), 'google/gemini-4-hydrogen');
  assert.equal(summary.normalizeObservedModelId('gpt-6.3-astra'), 'openai/gpt-6.3-astra');
  assert.equal(speeds.get('deepseek/deepseek-v4.1-flash'), 30000);
  assert.equal(speeds.get('openai/gpt-6.3-astra'), 999999);
  const result = summary.buildSubscriptionSummary(fixture({
    limits: liveLimits(),
    throughput: {
      'gpt-6.3-astra': { timedOutputTokens: 999999, timedDurationMs: 1000 },
      'deepseek-v4.1-flash-sg': { timedOutputTokens: 30000, timedDurationMs: 1000 }
    }
  }));
  assert.equal(result.items.find((item) => item.key === 'fastest').modelName, 'Gemini 4 Hydrogen');
});

test('the richest remaining model follows the tightest window of each provider', () => {
  const limits = [
    okProvider('antigravity', [{ kind: 'weekly', remainingPercent: 80 }, { kind: 'session', remainingPercent: 20 }]),
    okProvider('workbuddy', [{ kind: 'balance', remainingPercent: 50 }]),
    okProvider('codex', [{ kind: 'weekly', remainingPercent: 60 }])
  ];
  const result = summary.buildSubscriptionSummary(fixture({ limits }));
  const richest = result.items.find((item) => item.key === 'richestRemaining');
  assert.equal(richest.provider, 'codex');
  assert.equal(richest.modelName, 'GPT-6.3 Astra');
  assert.equal(richest.remainingPercent, 60);
});

test('providers without usable data fall back to an explicit unavailable item', () => {
  const result = summary.buildSubscriptionSummary({
    settings: { limitProviders: '' },
    subscriptions: [],
    stats: { limits: { providers: [] } },
    now: new Date('2026-12-21T12:00:00Z')
  });
  assert.equal(result.items.length, 6);
  assert.ok(result.items.every((item) => item.available === false));
  assert.equal(result.items[0].sentence, '目前你的订阅中 暂无可用模型');
  assert.equal(result.items[5].sentence, '目前你的订阅中 暂无可用额度数据');
});

test('OpenRouter polishing is accepted only when all six choices and model names stay unchanged', () => {
  const result = summary.buildSubscriptionSummary(fixture({ limits: liveLimits() }));
  const polished = result.items.map((item) => item.sentence.replace('目前你的订阅中 ', '当前订阅里 '));
  const direct = summary.parsePolishedSentences(JSON.stringify({ sentences: polished }), result.items);
  assert.equal(direct.ok, true);
  assert.deepEqual(direct.sentences, polished);

  const fenced = summary.parsePolishedSentences(`\`\`\`json\n${JSON.stringify({ sentences: polished })}\n\`\`\``, result.items);
  assert.equal(fenced.ok, true);

  const swapped = polished.slice();
  swapped[0] = '当前订阅里 最快的模型是Gemini 4 Hydrogen，而不是GPT-6.3 Astra';
  assert.deepEqual(summary.parsePolishedSentences(JSON.stringify({ sentences: swapped }), result.items), {
    ok: false,
    error: 'unexpected_model_name'
  });

  const missing = polished.slice();
  missing[1] = '当前订阅里 编程能力很强';
  assert.deepEqual(summary.parsePolishedSentences(JSON.stringify({ sentences: missing }), result.items), {
    ok: false,
    error: 'missing_model_name'
  });

  assert.deepEqual(summary.parsePolishedSentences(JSON.stringify({ sentences: polished.slice(0, 5) }), result.items), {
    ok: false,
    error: 'invalid_sentence_count'
  });
  assert.deepEqual(summary.parsePolishedSentences(JSON.stringify({ sentences: [...polished.slice(0, 5), 'x'.repeat(181)] }), result.items), {
    ok: false,
    error: 'invalid_sentence_length'
  });
});

test('validatePolishedSentences restores canonical model-name spelling', () => {
  const result = summary.buildSubscriptionSummary(fixture({ limits: liveLimits() }));
  const sentences = result.items.map((item) => item.sentence);
  sentences[0] = '目前你的订阅中 最快的模型是gemini 4 hydrogen';
  const validated = summary.validatePolishedSentences(sentences, result.items);
  assert.equal(validated.ok, true);
  assert.equal(validated.sentences[0], '目前你的订阅中 最快的模型是Gemini 4 Hydrogen');
});

test('each answer names the subscription it came from using plan, account, and saved subscription data', () => {
  const result = summary.buildSubscriptionSummary(fixture({
    limits: [
      { provider: 'antigravity', status: 'ok', planLabel: 'Google AI Pro', windows: [{ kind: 'weekly', remainingPercent: 98.645 }] },
      { provider: 'codex', status: 'ok', accountLabel: 'Plus', windows: [{ kind: 'weekly', remainingPercent: 22 }] },
      { provider: 'opencode', status: 'ok', accountLabel: 'Free', windows: [] },
      { provider: 'workbuddy', status: 'ok', accountLabel: 'Personal', windows: [{ kind: 'balance', remainingPercent: 99.529 }] }
    ],
    subscriptions: [
      { provider: 'codex', customName: '', planName: 'Plus', startDate: '2026-11-21', endDate: '2026-12-21' }
    ]
  }));
  const byKey = Object.fromEntries(result.items.map((item) => [item.key, item]));
  assert.equal(byKey.fastest.sourceLabel, 'Google AI Pro');
  assert.equal(byKey.strongestCoding.sourceLabel, 'ChatGPT Plus');
  assert.equal(byKey.strongestImageGeneration.sourceLabel, 'Google AI Pro');
  assert.equal(byKey.richestRemaining.sourceLabel, 'WorkBuddy Personal');
  assert.equal(summary.providerSourceLabel('opencode', {
    limitRows: [{ provider: 'opencode', status: 'ok', accountLabel: 'Free' }]
  }), 'OpenCode Free');
  assert.equal(summary.providerSourceLabel('codex', {
    limitRows: [{ provider: 'codex', status: 'ok', accountLabel: 'Plus' }],
    subscriptions: [{ provider: 'codex', customName: 'My Coding Plan', planName: 'Plus', startDate: '2026-11-21', endDate: '2026-12-31' }],
    today: '2026-12-21'
  }), 'My Coding Plan');
  assert.equal(summary.providerSourceLabel('antigravity', {
    subscriptions: [{
      provider: 'antigravity',
      planName: 'Google AI Pro',
      startDate: '2026-11-26',
      interval: 'year',
      intervalCount: 1,
      autoRenew: true
    }],
    today: '2026-12-21'
  }), 'Google AI Pro');
});

test('localDateKey formats the local calendar day', () => {
  assert.equal(summary.localDateKey(new Date(2026, 11, 21, 23, 59)), '2026-12-21');
  assert.equal(summary.localDateKey(new Date(2026, 0, 2, 0, 1)), '2026-01-02');
});

test('an ended Codex Plus subscription on the Free plan does not unlock GPT-6.3', () => {
  const input = fixture({
    limits: [
      okProvider('antigravity', [{ kind: 'weekly', remainingPercent: 98.645 }]),
      {
        provider: 'codex',
        status: 'ok',
        accountLabel: 'Free',
        windows: [{ kind: 'billing', remainingPercent: 100 }]
      },
      okProvider('workbuddy', [{ kind: 'balance', remainingPercent: 99.6 }]),
      { provider: 'opencode', status: 'ok', accountLabel: 'Free', windows: [] }
    ],
    subscriptions: [{
      provider: 'codex',
      planName: 'Plus',
      startDate: '2026-11-21',
      endDate: '2026-12-21'
    }]
  });
  input.now = new Date('2026-12-25T12:00:00+08:00');
  const result = summary.buildSubscriptionSummary(input);
  const byKey = Object.fromEntries(result.items.map((item) => [item.key, item]));
  assert.equal(result.providers.includes('codex'), false);
  assert.ok(result.items.every((item) => item.provider !== 'codex'));
  assert.match(result.signature, /^2026-12-25\|/);
  assert.equal(result.signature.includes('codex'), false);
  assert.equal(byKey.strongestCoding.modelName, 'Gemini 4 Argon');
  assert.equal(byKey.strongestDesktop.modelName, 'DeepSeek V4.1 Flash');
  assert.equal(byKey.richestRemaining.modelName, 'Tencent Hy4');
  assert.equal(byKey.richestRemaining.sourceLabel, 'WorkBuddy');
  assert.equal(result.sentences.some((sentence) => sentence.includes('GPT-6.3')), false);
});

test('the live Free plan row overrides an outdated active Codex Plus record', () => {
  const input = fixture({
    limits: [
      {
        provider: 'codex',
        status: 'ok',
        accountLabel: 'Free',
        windows: [{ kind: 'billing', remainingPercent: 100 }]
      },
      okProvider('antigravity', [{ kind: 'weekly', remainingPercent: 90 }])
    ],
    subscriptions: [{
      provider: 'codex',
      planName: 'Plus',
      startDate: '2026-11-21',
      endDate: '2026-12-31'
    }]
  });
  input.now = new Date('2026-12-25T12:00:00+08:00');
  const result = summary.buildSubscriptionSummary(input);
  assert.equal(result.providers.includes('codex'), false);
  assert.equal(summary.providerSourceLabel('codex', {
    limitRows: [{ provider: 'codex', status: 'ok', accountLabel: 'Free' }],
    subscriptions: [{
      provider: 'codex',
      planName: 'Plus',
      startDate: '2026-11-21',
      endDate: '2026-12-21'
    }],
    today: '2026-12-25'
  }), 'ChatGPT Free');
});

test('a paid Codex row still unlocks its catalog models', () => {
  const input = fixture({
    limits: [
      {
        provider: 'codex',
        status: 'ok',
        accountLabel: 'Plus',
        windows: [{ kind: 'weekly', remainingPercent: 80 }]
      }
    ]
  });
  input.now = new Date('2026-12-25T12:00:00+08:00');
  const result = summary.buildSubscriptionSummary(input);
  assert.equal(result.providers.includes('codex'), true);
  assert.equal(result.items.find((item) => item.key === 'strongestCoding').modelName, 'GPT-6.3 Astra');
});
