'use strict';

// Deterministic subscription model ranking for the TOTAL TOKENS summary.
//
// The model table is deliberately local: the six answers must be reproducible
// from the user's active subscriptions and quota data, never invented by a
// language model. OpenRouter's free router may only polish the wording of the
// six sentences; its output is validated against the local choices before it is
// allowed to replace them.

const SUMMARY_ITEM_KEYS = Object.freeze([
  'fastest',
  'strongestCoding',
  'strongestDesktop',
  'strongestImageGeneration',
  'strongestImageRecognition',
  'richestRemaining'
]);

const PROVIDER_LABELS = Object.freeze({
  antigravity: 'Google AI Pro',
  gemini: 'Google Gemini',
  codex: 'ChatGPT Codex',
  opencode: 'OpenCode',
  workbuddy: 'WorkBuddy',
  claude: 'Claude',
  openrouter: 'OpenRouter',
  cursor: 'Cursor',
  copilot: 'GitHub Copilot',
  kimi: 'Kimi',
  grok: 'Grok',
  zai: 'Z.ai',
  zaiteam: 'Z.ai Team',
  deepseek: 'DeepSeek',
  minimax: 'MiniMax',
  alibaba: 'Alibaba Qwen'
});

const PROVIDER_ALIASES = Object.freeze({
  chatgpt: 'codex',
  openai: 'codex',
  'chatgpt-plus': 'codex',
  google: 'antigravity',
  'google-ai-pro': 'antigravity',
  anthropic: 'claude',
  'z-ai': 'zai',
  'z.ai': 'zai',
  qwen: 'alibaba',
  moonshot: 'kimi',
  xai: 'grok',
  'x-ai': 'grok'
});

// score fields are 0-100 capability tiers used only for ordering. They are not
// shown to the user; the evidence that actually varies by account (remaining
// quota and observed output speed) is layered on top at selection time.
function catalogModel(id, name, providers, input, output, scores, freeProviders = []) {
  return Object.freeze({
    id,
    name,
    providers: Object.freeze(providers),
    freeProviders: Object.freeze(freeProviders),
    input: Object.freeze(input),
    output: Object.freeze(output),
    speed: scores.speed,
    coding: scores.coding ?? 0,
    desktop: scores.desktop ?? 0,
    imageGeneration: scores.imageGeneration ?? 0,
    imageRecognition: scores.imageRecognition ?? 0
  });
}

const MODEL_CATALOG = Object.freeze([
  catalogModel('openai/gpt-6.3-astra', 'GPT-6.3 Astra', ['codex', 'opencode', 'cursor', 'copilot'], ['file', 'image', 'text', 'audio'], ['text'], { speed: 74, coding: 100, desktop: 100, imageRecognition: 96 }),
  catalogModel('openai/gpt-6.2-astra', 'GPT-6.2 Astra', ['codex', 'opencode', 'cursor', 'copilot'], ['file', 'image', 'text'], ['text'], { speed: 68, coding: 95, desktop: 95, imageRecognition: 93 }),
  catalogModel('openai/gpt-6.2-sol', 'GPT-6.2 Sol', ['codex', 'opencode', 'cursor', 'copilot'], ['file', 'image', 'text'], ['text'], { speed: 86, coding: 91, desktop: 90, imageRecognition: 88 }),
  catalogModel('openai/gpt-6.1-sol', 'GPT-6.1 Sol', ['codex', 'cursor', 'copilot'], ['file', 'image', 'text'], ['text'], { speed: 85, coding: 88, desktop: 88, imageRecognition: 86 }),
  catalogModel('openai/gpt-6-luna', 'GPT-6 Luna', ['codex'], ['file', 'image', 'text'], ['text'], { speed: 94, coding: 80, desktop: 79, imageRecognition: 80 }),
  catalogModel('openai/gpt-5.4-image-2', 'GPT-5.4 Image 2', ['codex', 'cursor', 'copilot'], ['image', 'text', 'file'], ['image', 'text'], { speed: 60, coding: 70, desktop: 65, imageGeneration: 94, imageRecognition: 88 }),

  catalogModel('google/gemini-4-argon', 'Gemini 4 Argon', ['antigravity', 'gemini', 'cursor', 'copilot'], ['audio', 'file', 'image', 'text', 'video'], ['text'], { speed: 80, coding: 96, desktop: 94, imageRecognition: 99 }),
  catalogModel('google/gemini-4-carbon', 'Gemini 4 Carbon', ['antigravity', 'gemini'], ['audio', 'file', 'image', 'text', 'video'], ['text'], { speed: 85, coding: 94, desktop: 93, imageRecognition: 95 }),
  catalogModel('google/gemini-4-neon', 'Gemini 4 Neon', ['antigravity', 'gemini'], ['audio', 'file', 'image', 'text', 'video'], ['text'], { speed: 92, coding: 91, desktop: 90, imageRecognition: 92 }),
  catalogModel('google/gemini-4-hydrogen', 'Gemini 4 Hydrogen', ['antigravity', 'gemini'], ['audio', 'file', 'image', 'text', 'video'], ['text'], { speed: 99, coding: 88, desktop: 86, imageRecognition: 90 }),
  catalogModel('google/gemini-nano-banana-3', 'Nano Banana 3', ['antigravity', 'gemini'], ['image', 'text'], ['image', 'text'], { speed: 88, coding: 50, desktop: 50, imageGeneration: 99, imageRecognition: 95 }),
  catalogModel('google/gemini-nano-banana-2.1', 'Nano Banana 2.1', ['antigravity', 'gemini'], ['image', 'text'], ['image', 'text'], { speed: 90, coding: 45, desktop: 45, imageGeneration: 95, imageRecognition: 91 }),
  catalogModel('google/gemini-omni-1.2-flash', 'Gemini Omni 1.2 Flash', ['antigravity', 'gemini'], ['text', 'image', 'video'], ['text', 'video'], { speed: 82, coding: 70, desktop: 65, imageRecognition: 85 }),

  catalogModel('deepseek/deepseek-v4.1-flash-1214', 'DeepSeek V4.1 Flash 1214', ['opencode', 'deepseek'], ['text', 'image'], ['text'], { speed: 90, coding: 90, desktop: 96, imageRecognition: 88 }),
  // OpenCode's Free plan is a gateway for its free model only; the paid GPT,
  // Claude and flagship routes must not become available from a free-plan row.
  catalogModel('deepseek/deepseek-v4.1-flash', 'DeepSeek V4.1 Flash', ['opencode', 'deepseek'], ['text', 'image'], ['text'], { speed: 91, coding: 89, desktop: 94, imageRecognition: 86 }, ['opencode']),

  catalogModel('anthropic/claude-opus-5.5', 'Claude Opus 5.5', ['claude', 'cursor', 'copilot'], ['text', 'image', 'file'], ['text'], { speed: 70, coding: 98, desktop: 97, imageRecognition: 93 }),
  catalogModel('anthropic/claude-sonnet-5.5', 'Claude Sonnet 5.5', ['claude', 'cursor', 'copilot'], ['text', 'image', 'file'], ['text'], { speed: 85, coding: 94, desktop: 92, imageRecognition: 90 }),
  catalogModel('anthropic/claude-haiku-5.5', 'Claude Haiku 5.5', ['claude', 'cursor', 'copilot'], ['text', 'image', 'file'], ['text'], { speed: 93, coding: 84, desktop: 85, imageRecognition: 85 }),
  catalogModel('anthropic/claude-fable-5.2', 'Claude Fable 5.2', ['claude'], ['text', 'image', 'file'], ['text'], { speed: 64, coding: 99, desktop: 95, imageRecognition: 97 }),
  catalogModel('anthropic/claude-mythos-5.2', 'Claude Mythos 5.2', ['claude'], ['text', 'image', 'file'], ['text'], { speed: 64, coding: 99, desktop: 95, imageRecognition: 97 }),

  catalogModel('tencent/hy4', 'Tencent Hy4', ['workbuddy'], ['text', 'image'], ['text'], { speed: 80, coding: 92, desktop: 90, imageRecognition: 85 }),
  catalogModel('tencent/hy4-flash', 'Tencent Hy4 Flash', ['workbuddy'], ['text', 'image'], ['text'], { speed: 92, coding: 82, desktop: 80, imageRecognition: 78 }),

  catalogModel('x-ai/grok-4.7', 'Grok 4.7', ['grok'], ['text', 'image', 'file'], ['text'], { speed: 80, coding: 96, desktop: 94, imageRecognition: 93 }),
  catalogModel('moonshotai/kimi-k3.1-pro', 'Kimi K3.1 Pro', ['kimi'], ['text', 'image', 'video'], ['text'], { speed: 75, coding: 95, desktop: 91, imageRecognition: 90 }),
  catalogModel('z-ai/glm-5.4', 'GLM 5.4', ['zai', 'zaiteam'], ['text', 'image', 'video'], ['text'], { speed: 82, coding: 93, desktop: 90, imageRecognition: 92 }),
  catalogModel('qwen/qwen4-max', 'Qwen4 Max', ['alibaba'], ['text', 'image', 'video'], ['text'], { speed: 78, coding: 92, desktop: 89, imageRecognition: 91 }),
  catalogModel('minimax/minimax-m4', 'MiniMax M4', ['minimax'], ['text', 'image', 'video'], ['text'], { speed: 84, coding: 91, desktop: 88, imageRecognition: 88 })
]);

const MODEL_BY_ID = new Map(MODEL_CATALOG.map((model) => [model.id, model]));
const KNOWN_MODEL_NAMES = Object.freeze(MODEL_CATALOG.map((model) => model.name));

const PROVIDER_FLAGSHIPS = Object.freeze({
  antigravity: 'google/gemini-4-argon',
  gemini: 'google/gemini-4-argon',
  codex: 'openai/gpt-6.3-astra',
  opencode: 'deepseek/deepseek-v4.1-flash-1214',
  workbuddy: 'tencent/hy4',
  claude: 'anthropic/claude-opus-5.5',
  openrouter: 'x-ai/grok-4.7',
  cursor: 'openai/gpt-6.3-astra',
  copilot: 'openai/gpt-6.3-astra',
  kimi: 'moonshotai/kimi-k3.1-pro',
  grok: 'x-ai/grok-4.7',
  zai: 'z-ai/glm-5.4',
  zaiteam: 'z-ai/glm-5.4',
  deepseek: 'deepseek/deepseek-v4.1-flash-1214',
  minimax: 'minimax/minimax-m4',
  alibaba: 'qwen/qwen4-max'
});

const MODEL_ALIASES = Object.freeze({
  'gemini-4-hydrogen-tiered-high': 'google/gemini-4-hydrogen',
  'gemini-4-hydrogen-tiered-medium': 'google/gemini-4-hydrogen',
  'gemini-4-hydrogen-tiered-low': 'google/gemini-4-hydrogen',
  'gemini-4-neon-tiered-high': 'google/gemini-4-neon',
  'gemini-4-argon-tiered-high': 'google/gemini-4-argon',
  'deepseek-v4.1-flash-free': 'deepseek/deepseek-v4.1-flash',
  'deepseek-v4.1-flash-sg': 'deepseek/deepseek-v4.1-flash',
  'deepseek-v4.1-flash-1214': 'deepseek/deepseek-v4.1-flash-1214'
});

const ACTIVE_SUBSCRIPTION_STATUSES = new Set(['active', 'cancelling', 'topup']);

function finiteNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function cleanText(value) {
  return String(value === null || value === undefined ? '' : value).trim();
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function localDateKey(now = new Date()) {
  const date = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(date.getTime())) return '';
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function normalizeProviderId(value) {
  const raw = cleanText(value).toLowerCase();
  if (!raw) return '';
  return PROVIDER_ALIASES[raw] || raw;
}

function parseLimitProviders(value) {
  if (Array.isArray(value)) return value.map(normalizeProviderId).filter(Boolean);
  return cleanText(value).split(',').map(normalizeProviderId).filter(Boolean);
}

function modelAvailableForProvider(model, providerId, { freePlan = false } = {}) {
  const provider = normalizeProviderId(providerId);
  if (!provider) return false;
  if (provider === 'openrouter') return true;
  const listed = model.providers.some((entry) => normalizeProviderId(entry) === provider);
  if (!listed) return false;
  if (!freePlan) return true;
  return model.freeProviders.some((entry) => normalizeProviderId(entry) === provider);
}

function defaultSubscriptionStatus(subscription, today) {
  // Keep this module usable independently in tests and the worker. The
  // authoritative status helper is used when it is available.
  try {
    const display = require('./subscriptionDisplay');
    if (typeof display?.subscriptionStatus === 'function') return display.subscriptionStatus(subscription, today);
  } catch (_) { /* fall through */ }
  const end = cleanText(subscription?.endDate);
  if (end && today && end < today) return 'ended';
  const start = cleanText(subscription?.startDate);
  if (start && today && start > today) return 'scheduled';
  return 'active';
}

function subscriptionPlanName(subscription) {
  const periods = Array.isArray(subscription?.periods) ? subscription.periods : [];
  return cleanText(subscription?.planName)
    || cleanText(periods[periods.length - 1]?.planName);
}

function isFreePlanName(value) {
  const label = cleanText(value)
    .toLowerCase()
    .replace(/^(?:codex|chatgpt|openai)\s+/, '')
    .replace(/\s+plan$/, '')
    .trim();
  return label === 'free';
}

function isFreePlanLimitRow(row) {
  return [row?.planLabel, row?.accountLabel, row?.plan]
    .some((label) => isFreePlanName(label));
}

function freePlanProviderIds({ subscriptions = [], limitRows = [], now = new Date() } = {}) {
  const today = localDateKey(now);
  const rows = Array.isArray(limitRows) ? limitRows : [];
  const result = new Set();
  const rowsByProvider = new Map();
  for (const row of rows) {
    if (cleanText(row?.status).toLowerCase() !== 'ok') continue;
    const provider = normalizeProviderId(row?.provider);
    if (!provider) continue;
    if (!rowsByProvider.has(provider)) rowsByProvider.set(provider, []);
    rowsByProvider.get(provider).push(row);
  }
  for (const [provider, providerRows] of rowsByProvider) {
    // Live rows are authoritative: one paid row means the provider has paid
    // access; rows that are all Free mean only free models apply.
    if (providerRows.every(isFreePlanLimitRow)) result.add(provider);
  }
  const paidSubscriptions = new Set();
  const freeSubscriptions = new Set();
  for (const subscription of Array.isArray(subscriptions) ? subscriptions : []) {
    if (!subscription) continue;
    const provider = normalizeProviderId(subscription.provider);
    if (!provider || rowsByProvider.has(provider)) continue;
    if (!ACTIVE_SUBSCRIPTION_STATUSES.has(defaultSubscriptionStatus(subscription, today))) continue;
    if (isFreePlanName(subscriptionPlanName(subscription))) freeSubscriptions.add(provider);
    else paidSubscriptions.add(provider);
  }
  for (const provider of freeSubscriptions) {
    if (!paidSubscriptions.has(provider)) result.add(provider);
  }
  return result;
}

// Codex's free plan keeps a healthy-looking limit row (100% remaining) but it
// does not include the paid GPT models in the catalog. Treat a free-plan row as
// quota information only, never as entitlement to paid models.
function limitRowProvidesModels(row) {
  if (cleanText(row?.status).toLowerCase() !== 'ok') return false;
  // Codex Free has no free catalog model; OpenCode Free still serves its
  // free DeepSeek model through the plan filter in buildSubscriptionSummary.
  if (normalizeProviderId(row?.provider) === 'codex' && isFreePlanLimitRow(row)) return false;
  return true;
}

function subscriptionProvidesModels(subscription, today, { codexFreeOnly = false } = {}) {
  if (!subscription) return false;
  const provider = normalizeProviderId(subscription.provider);
  if (provider === 'codex') {
    if (codexFreeOnly) return false;
    if (isFreePlanName(subscriptionPlanName(subscription))) return false;
  }
  return ACTIVE_SUBSCRIPTION_STATUSES.has(defaultSubscriptionStatus(subscription, today));
}

function activeProviderIds({ subscriptions = [], limitRows = [], now = new Date() } = {}) {
  const today = localDateKey(now);
  const rows = Array.isArray(limitRows) ? limitRows : [];
  const codexOkRows = rows.filter((row) =>
    cleanText(row?.status).toLowerCase() === 'ok'
    && normalizeProviderId(row?.provider) === 'codex');
  const codexFreeOnly = codexOkRows.length > 0 && codexOkRows.every((row) => isFreePlanLimitRow(row));
  const providers = [];
  const seen = new Set();
  const add = (value) => {
    const provider = normalizeProviderId(value);
    if (!provider || seen.has(provider)) return;
    seen.add(provider);
    providers.push(provider);
  };
  for (const row of rows) {
    if (!limitRowProvidesModels(row)) continue;
    add(row?.provider);
  }
  for (const subscription of Array.isArray(subscriptions) ? subscriptions : []) {
    if (!subscription) continue;
    if (!subscriptionProvidesModels(subscription, today, { codexFreeOnly })) continue;
    add(subscription.provider);
  }
  return providers;
}

function windowRemainingPercent(window) {
  const direct = finiteNumber(window?.remainingPercent);
  if (direct !== null) return Math.max(0, Math.min(100, direct));
  const usedPercent = finiteNumber(window?.usedPercent);
  if (usedPercent !== null) return Math.max(0, Math.min(100, 100 - usedPercent));
  const remaining = finiteNumber(window?.remaining);
  const limit = finiteNumber(window?.limit);
  if (remaining !== null && limit !== null && limit > 0) {
    return Math.max(0, Math.min(100, (remaining / limit) * 100));
  }
  return null;
}

function providerWorstRemaining(limitRows = []) {
  const byProvider = new Map();
  for (const row of Array.isArray(limitRows) ? limitRows : []) {
    if (cleanText(row?.status).toLowerCase() !== 'ok') continue;
    const provider = normalizeProviderId(row?.provider);
    if (!provider) continue;
    const values = Array.isArray(row.windows)
      ? row.windows.map(windowRemainingPercent).filter((value) => value !== null)
      : [];
    // A balance without windows still carries a usable reading.
    if (values.length === 0) {
      const balanceAmount = finiteNumber(row?.balance?.amount);
      const balanceLimit = finiteNumber(row?.balance?.limit);
      if (balanceAmount !== null && balanceLimit !== null && balanceLimit > 0) {
        values.push(Math.max(0, Math.min(100, (balanceAmount / balanceLimit) * 100)));
      }
    }
    if (values.length === 0) continue;
    const worst = Math.min(...values);
    const current = byProvider.get(provider);
    byProvider.set(provider, current === undefined ? worst : Math.min(current, worst));
  }
  return byProvider;
}

function normalizeObservedModelId(rawId) {
  const raw = cleanText(rawId).toLowerCase();
  if (!raw) return '';
  if (MODEL_ALIASES[raw]) return MODEL_ALIASES[raw];
  const tail = raw.includes('/') ? raw.slice(raw.lastIndexOf('/') + 1) : raw;
  if (MODEL_ALIASES[tail]) return MODEL_ALIASES[tail];
  const stripped = tail
    .replace(/-tiered-(?:high|medium|low)$/, '')
    .replace(/-(?:free|sg)$/, '');
  if (MODEL_ALIASES[stripped]) return MODEL_ALIASES[stripped];
  const exact = MODEL_CATALOG.find((model) => model.id === raw || model.id.endsWith(`/${tail}`));
  if (exact) return exact.id;
  return MODEL_CATALOG.find((model) => model.id.endsWith(`/${stripped}`))?.id || '';
}

function observedOutputSpeed(modelThroughput) {
  const speeds = new Map();
  for (const [rawId, counters] of Object.entries(modelThroughput || {})) {
    const output = finiteNumber(counters?.timedOutputTokens);
    const duration = finiteNumber(counters?.timedDurationMs);
    if (!(output > 0) || !(duration > 0)) continue;
    const modelId = normalizeObservedModelId(rawId);
    if (!modelId) continue;
    const speed = Math.min(1e9, (output * 1000) / duration);
    speeds.set(modelId, Math.max(speeds.get(modelId) || 0, speed));
  }
  return speeds;
}

function primaryProviderForModel(model, activeProviders, freePlanProviders = new Set()) {
  const available = (provider) => modelAvailableForProvider(model, provider, {
    freePlan: freePlanProviders.has(normalizeProviderId(provider))
  });
  const primary = model.providers.find((provider) => {
    const id = normalizeProviderId(provider);
    return activeProviders.includes(id) && available(id);
  });
  if (primary) return normalizeProviderId(primary);
  if (activeProviders.includes('openrouter') && available('openrouter')) return 'openrouter';
  return activeProviders.find((provider) => available(provider)) || '';
}

function selectBestModel(metric, { models, activeProviders, observedSpeeds = new Map(), freePlanProviders = new Set() }) {
  const candidates = [];
  for (const model of models) {
    if (metric === 'imageGeneration' && !model.output.includes('image')) continue;
    if (metric === 'imageRecognition' && !model.input.includes('image')) continue;
    const staticScore = finiteNumber(model[metric]);
    if (!(staticScore > 0)) continue;
    const observedSpeed = observedSpeeds.get(model.id) || 0;
    // Observed throughput is a small tie-breaker, never enough to override a
    // clear capability ranking. This keeps the daily result stable even when a
    // fast client-side route has a short burst of unusually high throughput.
    const observationBonus = metric === 'speed' ? Math.min(5, (observedSpeed / 100) * 5) : 0;
    candidates.push({
      model,
      provider: primaryProviderForModel(model, activeProviders, freePlanProviders),
      score: staticScore + observationBonus,
      staticScore,
      observedSpeed
    });
  }
  candidates.sort((a, b) => (b.score - a.score)
    || (b.staticScore - a.staticScore)
    || (b.observedSpeed - a.observedSpeed)
    || a.model.id.localeCompare(b.model.id));
  return candidates[0] || null;
}

function sentenceFor(key, modelName, available) {
  if (!available) {
    return key === 'richestRemaining'
      ? '目前你的订阅中 暂无可用额度数据'
      : '目前你的订阅中 暂无可用模型';
  }
  if (key === 'fastest') return `目前你的订阅中 最快的模型是${modelName}`;
  if (key === 'strongestCoding') return `目前你的订阅中 最强的编程模型是${modelName}`;
  if (key === 'strongestDesktop') return `目前你的订阅中 最强的桌面操作模型是${modelName}`;
  if (key === 'strongestImageGeneration') return `目前你的订阅中 最强的图片处理模型是${modelName}`;
  if (key === 'strongestImageRecognition') return `目前你的订阅中 最强的图片识别模型是${modelName}`;
  return `目前你的订阅中 最富裕的剩余模型是${modelName}`;
}

function summarySignature(dateKey, items) {
  return [dateKey, ...(items || []).map((item) => `${item.key}:${item.available ? `${item.provider}:${item.modelId}` : ''}`)].join('|');
}

function providerSourceLabel(provider, { limitRows = [], subscriptions = [], today = '', providerLabel = '' } = {}) {
  const row = (Array.isArray(limitRows) ? limitRows : []).find((entry) =>
    normalizeProviderId(entry?.provider) === provider && cleanText(entry?.status).toLowerCase() === 'ok')
    || (Array.isArray(limitRows) ? limitRows : []).find((entry) => normalizeProviderId(entry?.provider) === provider);
  const matches = (Array.isArray(subscriptions) ? subscriptions : [])
    .filter((subscription) => subscription && normalizeProviderId(subscription.provider) === provider);
  const subscription = matches.find((item) => ACTIVE_SUBSCRIPTION_STATUSES.has(defaultSubscriptionStatus(item, today)));
  const customName = cleanText(subscription?.customName);
  if (customName) return customName;
  const planName = subscriptionPlanName(subscription);
  const planLabel = cleanText(row?.planLabel);
  const accountLabel = cleanText(row?.accountLabel);
  const base = providerLabel || PROVIDER_LABELS[provider] || provider;
  if (planLabel) return planLabel;
  if (provider === 'codex') {
    // The live billing plan wins over an expired saved subscription: a lapsed
    // Plus record must not label the current Free account as ChatGPT Plus.
    const tier = accountLabel || planName;
    if (tier) return /^chatgpt\b/i.test(tier) ? tier : `ChatGPT ${tier}`;
    return base;
  }
  if (planName) {
    const lowerPlan = planName.toLowerCase();
    const lowerBase = base.toLowerCase();
    if (lowerPlan === lowerBase || lowerPlan.startsWith(`${lowerBase} `)) return planName;
    return `${base} ${planName}`;
  }
  if ((provider === 'opencode' || provider === 'workbuddy') && accountLabel) return `${base} ${accountLabel}`;
  return base;
}

function buildSubscriptionSummary({ settings = {}, subscriptions = [], stats = null, now = new Date() } = {}) {
  const date = now instanceof Date ? now : new Date(now);
  const dateKey = localDateKey(date);
  const limitRows = stats?.limits?.providers || [];
  const providers = activeProviderIds({ subscriptions, limitRows, now: date });
  const activeSet = new Set(providers);
  // OpenCode Free is a model gateway rather than a per-model subscription. If a
  // user enabled it through limits only, its catalog models still apply.
  const enabledProviders = parseLimitProviders(settings?.limitProviders)
    .filter((provider) => provider && (activeSet.has(provider) || limitRows.some((row) => normalizeProviderId(row?.provider) === provider && limitRowProvidesModels(row))));
  for (const provider of enabledProviders) if (!activeSet.has(provider)) { activeSet.add(provider); providers.push(provider); }
  const freePlanProviders = freePlanProviderIds({ limitRows, subscriptions, now: date });
  const providerCanUseModel = (provider, model) => modelAvailableForProvider(model, provider, {
    freePlan: freePlanProviders.has(normalizeProviderId(provider))
  });
  const catalog = MODEL_CATALOG.filter((model) => providers.some((provider) => providerCanUseModel(provider, model)));
  const observedSpeeds = observedOutputSpeed(stats?.periods?.month?.modelThroughput);

  const makeItem = (key, candidate, extra = {}) => {
    if (!candidate) {
      return {
        key,
        available: false,
        modelId: '',
        modelName: '',
        provider: '',
        providerLabel: '',
        sourceLabel: '',
        sentence: sentenceFor(key, '', false),
        ...extra
      };
    }
    const { model, provider } = candidate;
    const providerLabel = PROVIDER_LABELS[provider] || provider;
    return {
      key,
      available: true,
      modelId: model.id,
      modelName: model.name,
      provider,
      providerLabel,
      sourceLabel: providerSourceLabel(provider, { limitRows, subscriptions, today: dateKey, providerLabel }),
      sentence: sentenceFor(key, model.name, true),
      ...extra
    };
  };

  const fastest = selectBestModel('speed', { models: catalog, activeProviders: providers, observedSpeeds, freePlanProviders });
  const coding = selectBestModel('coding', { models: catalog, activeProviders: providers, freePlanProviders });
  const desktop = selectBestModel('desktop', { models: catalog, activeProviders: providers, freePlanProviders });
  const imageGeneration = selectBestModel('imageGeneration', { models: catalog, activeProviders: providers, freePlanProviders });
  const imageRecognition = selectBestModel('imageRecognition', { models: catalog, activeProviders: providers, freePlanProviders });

  const remainingByProvider = providerWorstRemaining(limitRows);
  let richest = null;
  for (const provider of providers) {
    const remainingPercent = remainingByProvider.get(provider);
    if (remainingPercent === undefined) continue;
    const flagshipId = PROVIDER_FLAGSHIPS[provider];
    const model = flagshipId ? MODEL_BY_ID.get(flagshipId) : null;
    const candidate = model && providerCanUseModel(provider, model) ? { model, provider, remainingPercent } : null;
    if (!candidate) continue;
    if (!richest
      || candidate.remainingPercent > richest.remainingPercent
      || (candidate.remainingPercent === richest.remainingPercent
        && candidate.model.id.localeCompare(richest.model.id) < 0)) {
      richest = candidate;
    }
  }
  // If no quota percentage is available yet, still name a model from the first
  // active subscription rather than inventing a synthetic quota reading.
  if (!richest && providers.length > 0) {
    const provider = providers[0];
    const flagshipId = PROVIDER_FLAGSHIPS[provider];
    const model = flagshipId ? MODEL_BY_ID.get(flagshipId) : null;
    if (model && providerCanUseModel(provider, model)) richest = { model, provider, remainingPercent: null };
  }

  const items = [
    makeItem('fastest', fastest, { speed: fastest ? Number(fastest.score.toFixed(2)) : null, observedTokensPerSecond: fastest?.observedSpeed ? Number(fastest.observedSpeed.toFixed(2)) : null }),
    makeItem('strongestCoding', coding, { score: coding?.staticScore ?? null }),
    makeItem('strongestDesktop', desktop, { score: desktop?.staticScore ?? null }),
    makeItem('strongestImageGeneration', imageGeneration, { score: imageGeneration?.staticScore ?? null }),
    makeItem('strongestImageRecognition', imageRecognition, { score: imageRecognition?.staticScore ?? null }),
    makeItem('richestRemaining', richest, {
      remainingPercent: richest && richest.remainingPercent !== null ? Number(richest.remainingPercent.toFixed(3)) : null
    })
  ];

  return {
    dateKey,
    generatedAt: date.toISOString(),
    providers,
    items,
    sentences: items.map((item) => item.sentence),
    signature: summarySignature(dateKey, items)
  };
}

function cleanSentence(value) {
  return cleanText(value).replace(/\s+/g, ' ');
}

function extractCandidateSentences(content) {
  const text = cleanText(content);
  if (!text) return null;
  const tryParse = (source) => {
    try {
      const parsed = JSON.parse(source);
      if (Array.isArray(parsed)) return parsed;
      if (Array.isArray(parsed?.sentences)) return parsed.sentences;
      if (Array.isArray(parsed?.summary)) return parsed.summary;
      if (typeof parsed?.sentences === 'string') return parsed.sentences.split(/\r?\n/);
      return null;
    } catch (_) {
      return null;
    }
  };
  const candidates = [text];
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) candidates.push(fenced[1].trim());
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) candidates.push(text.slice(firstBrace, lastBrace + 1));
  const firstBracket = text.indexOf('[');
  const lastBracket = text.lastIndexOf(']');
  if (firstBracket >= 0 && lastBracket > firstBracket) candidates.push(text.slice(firstBracket, lastBracket + 1));
  for (const candidate of candidates) {
    const parsed = tryParse(candidate);
    if (Array.isArray(parsed)) return parsed;
  }
  const lines = text.split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:\d+[.)、]|[-*•])\s*/, '').trim())
    .filter(Boolean);
  if (lines.length === SUMMARY_ITEM_KEYS.length) return lines;
  return lines;
}

function validatePolishedSentences(sentences, expectedItems) {
  const items = Array.isArray(expectedItems) ? expectedItems : [];
  if (!Array.isArray(sentences) || sentences.length !== items.length) {
    return { ok: false, error: 'invalid_sentence_count' };
  }
  const output = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    let sentence = cleanSentence(sentences[index]);
    if (!sentence || sentence.length > 180) return { ok: false, error: 'invalid_sentence_length' };
    if (item.available && item.modelName) {
      const expectedLower = item.modelName.toLowerCase();
      const sentenceLower = sentence.toLowerCase();
      const at = sentenceLower.indexOf(expectedLower);
      if (at < 0) return { ok: false, error: 'missing_model_name' };
      for (const known of KNOWN_MODEL_NAMES) {
        const knownLower = known.toLowerCase();
        if (knownLower === expectedLower) continue;
        if (expectedLower.includes(knownLower) && sentenceLower.includes(knownLower)) continue;
        if (sentenceLower.includes(knownLower)) return { ok: false, error: 'unexpected_model_name' };
      }
      // Keep the canonical spelling even if the model changed casing.
      sentence = sentence.slice(0, at) + item.modelName + sentence.slice(at + item.modelName.length);
    }
    output.push(sentence);
  }
  return { ok: true, sentences: output };
}

function parsePolishedSentences(content, expectedItems) {
  const candidates = extractCandidateSentences(content);
  if (!candidates) return { ok: false, error: 'empty_content' };
  return validatePolishedSentences(candidates, expectedItems);
}

module.exports = {
  SUMMARY_ITEM_KEYS,
  MODEL_CATALOG,
  PROVIDER_LABELS,
  PROVIDER_FLAGSHIPS,
  activeProviderIds,
  buildSubscriptionSummary,
  freePlanProviderIds,
  isFreePlanLimitRow,
  limitRowProvidesModels,
  extractCandidateSentences,
  finiteNumber,
  localDateKey,
  modelAvailableForProvider,
  normalizeObservedModelId,
  normalizeProviderId,
  observedOutputSpeed,
  parsePolishedSentences,
  providerSourceLabel,
  providerWorstRemaining,
  summarySignature,
  validatePolishedSentences
};
