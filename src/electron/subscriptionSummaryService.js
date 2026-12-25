'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createOutboundFetch } = require('../shared/outboundFetch');
const { readRegularFileNoFollow, writePrivateJsonAtomic } = require('../shared/credentialStore');
const { openrouterToken } = require('../shared/providers/openrouter/limits');
const {
  buildSubscriptionSummary,
  parsePolishedSentences,
  validatePolishedSentences
} = require('../shared/subscriptionSummary');

const SUMMARY_FILE_NAME = 'subscription-summary.json';
const SUMMARY_KEY_FILE_NAME = 'subscription-summary-key.json';
const OPENROUTER_CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_POLISH_MODEL = 'openrouter/free';
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_DAILY_CHECK_MS = 60_000;
const DEFAULT_INITIAL_DELAY_MS = 2_500;
const DEFAULT_NOTIFY_DEBOUNCE_MS = 350;
// Delays after the initial failure before each of the five automatic retries.
const RETRY_DELAYS_MS = Object.freeze([
  3 * 60 * 1000,
  10 * 60 * 1000,
  30 * 60 * 1000,
  60 * 60 * 1000,
  120 * 60 * 1000
]);

const SYSTEM_PROMPT = [
  '你只负责润色中文文案，不负责选择模型或判断事实。',
  '用户会给出 6 条已经确定的订阅模型结论。',
  '必须保留全部 6 条、原始顺序、每一条的模型名称和事实，不得添加或删除信息，不得替换成其他模型。',
  '只允许调整连接词和语气，使句子更自然。',
  '只输出严格 JSON 对象，格式为 {"sentences":["第一条","第二条","第三条","第四条","第五条","第六条"]}，不要输出 Markdown 或其他文字。'
].join('\n');

function cleanSecret(value) {
  return String(value === null || value === undefined ? '' : value).trim();
}

function emptyDocument() {
  return { version: 1, copy: null, attempt: null };
}

function normalizeTimestamp(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : '';
}

function normalizeDocument(value) {
  const source = value && typeof value === 'object' ? value : {};
  const copy = source.copy && typeof source.copy === 'object'
    && typeof source.copy.dateKey === 'string'
    && typeof source.copy.signature === 'string'
    && Array.isArray(source.copy.sentences)
    && source.copy.sentences.every((sentence) => typeof sentence === 'string')
    ? {
      dateKey: source.copy.dateKey,
      signature: source.copy.signature,
      sentences: source.copy.sentences.slice(),
      model: typeof source.copy.model === 'string' ? source.copy.model : OPENROUTER_POLISH_MODEL,
      generatedAt: typeof source.copy.generatedAt === 'string' ? source.copy.generatedAt : ''
    }
    : null;
  const retryCount = Number.isSafeInteger(source.attempt?.retryCount) && source.attempt.retryCount >= 0
    ? source.attempt.retryCount : 0;
  const attempt = source.attempt && typeof source.attempt === 'object'
    && typeof source.attempt.key === 'string'
    && (source.attempt.status === 'ok' || source.attempt.status === 'failed')
    ? {
      key: source.attempt.key,
      status: source.attempt.status,
      at: typeof source.attempt.at === 'string' ? source.attempt.at : '',
      error: typeof source.attempt.error === 'string' ? source.attempt.error : '',
      retryCount,
      nextRetryAt: normalizeTimestamp(source.attempt.nextRetryAt)
    }
    : null;
  return { version: 1, copy, attempt };
}

function readDocument(filePath, fsApi = fs) {
  try {
    return normalizeDocument(JSON.parse(fsApi.readFileSync(filePath, 'utf8')));
  } catch (error) {
    if (error?.code !== 'ENOENT') console.warn(`[subscription-summary] could not read state: ${error.message}`);
    return emptyDocument();
  }
}

function sanitizeError(error, apiKey = '') {
  let message = cleanSecret(error?.message || error || 'unknown error').replace(/\s+/g, ' ');
  if (apiKey) message = message.split(apiKey).join('[redacted]');
  return message.slice(0, 180);
}

function readSummaryKeyFile(userDataPath) {
  if (!userDataPath) return '';
  const filePath = path.join(userDataPath, SUMMARY_KEY_FILE_NAME);
  try {
    const raw = readRegularFileNoFollow(filePath, {
      description: 'Subscription summary key',
      encoding: 'utf8',
      maxBytes: 4096,
      mode: 0o600
    });
    const parsed = JSON.parse(raw);
    return cleanSecret(parsed?.openrouterApiKey || parsed?.apiKey);
  } catch (error) {
    if (error?.code !== 'ENOENT') console.warn(`[subscription-summary] could not read key file: ${sanitizeError(error)}`);
    return '';
  }
}

function resolveOpenRouterKey(settings = {}, env = process.env, storedKey = '') {
  const summaryOnly = cleanSecret(storedKey);
  if (summaryOnly) return summaryOnly;
  const direct = openrouterToken(env, settings?.openrouterApiKey);
  if (direct) return direct;
  for (const profile of Object.values(settings?.openrouterProfiles || {})) {
    if (!profile || profile.enabled === false) continue;
    const key = openrouterToken(env, profile.apiKey);
    if (key) return key;
  }
  return '';
}

function chatContent(data) {
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => typeof part === 'string' ? part : (typeof part?.text === 'string' ? part.text : ''))
      .join('\n');
  }
  return '';
}

async function callOpenRouterChat({ apiKey, localSentences, items, env = process.env, fetch: fetchImpl, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const fetchFn = createOutboundFetch(env, fetchImpl ? { fetch: fetchImpl } : {});
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), Math.max(100, Number(timeoutMs) || DEFAULT_TIMEOUT_MS)) : null;
  timer?.unref?.();
  try {
    const response = await fetchFn(OPENROUTER_CHAT_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://github.com/Javis603/token-monitor',
        'X-OpenRouter-Title': 'Token Monitor'
      },
      body: JSON.stringify({
        model: OPENROUTER_POLISH_MODEL,
        temperature: 0.2,
        max_tokens: 4096,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content: JSON.stringify({
              sentences: localSentences,
              models: (items || []).map((item) => ({ key: item.key, model: item.modelName, available: item.available }))
            })
          }
        ]
      }),
      signal: controller?.signal
    });
    if (!response?.ok) {
      let detail = '';
      try { detail = cleanSecret(await response.text()).slice(0, 120); } catch (_) {}
      const error = new Error(`OpenRouter request failed (${response?.status || 'unknown'})${detail ? `: ${detail}` : ''}`);
      error.statusCode = Number(response?.status) || null;
      throw error;
    }
    const data = await response.json();
    return {
      content: chatContent(data),
      model: typeof data?.model === 'string' && data.model.trim() ? data.model.trim() : OPENROUTER_POLISH_MODEL
    };
  } catch (error) {
    if (error?.name === 'AbortError') {
      const timeoutError = new Error('OpenRouter request timed out');
      timeoutError.code = 'ETIMEDOUT';
      throw timeoutError;
    }
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function createSubscriptionSummaryService(deps = {}) {
  const getSettings = typeof deps.getSettings === 'function' ? deps.getSettings : () => ({});
  const getSubscriptions = typeof deps.getSubscriptions === 'function' ? deps.getSubscriptions : () => [];
  const getStats = typeof deps.getStats === 'function' ? deps.getStats : () => null;
  const getUserDataPath = typeof deps.getUserDataPath === 'function' ? deps.getUserDataPath : () => '';
  const now = typeof deps.now === 'function' ? deps.now : () => new Date();
  const env = deps.env || process.env;
  const fetchImpl = typeof deps.fetch === 'function' ? deps.fetch : null;
  const filePath = deps.filePath || (getUserDataPath() ? path.join(getUserDataPath(), SUMMARY_FILE_NAME) : '');
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const dailyCheckMs = deps.dailyCheckMs ?? DEFAULT_DAILY_CHECK_MS;
  const initialDelayMs = deps.initialDelayMs ?? DEFAULT_INITIAL_DELAY_MS;
  const notifyDebounceMs = deps.notifyDebounceMs ?? DEFAULT_NOTIFY_DEBOUNCE_MS;
  const retryDelaysMs = Array.isArray(deps.retryDelaysMs)
    ? deps.retryDelaysMs.map((value) => Math.max(0, Number(value) || 0))
    : RETRY_DELAYS_MS.slice();
  const writeJson = typeof deps.writeJson === 'function' ? deps.writeJson : writePrivateJsonAtomic;
  const onState = typeof deps.onState === 'function' ? deps.onState : () => {};
  const logger = deps.logger || console;

  let document = filePath ? readDocument(filePath) : emptyDocument();
  let activeRefresh = null;
  let activeRefreshKey = '';
  let debounceTimer = null;
  let initialTimer = null;
  let intervalTimer = null;
  let retryTimer = null;
  let started = false;
  let stopped = false;
  let lastPushedSerialized = '';

  function currentDate() {
    const value = now();
    return value instanceof Date ? value : new Date(value);
  }

  function currentKey() {
    const settings = getSettings() || {};
    const storedKey = readSummaryKeyFile(getUserDataPath());
    return resolveOpenRouterKey(settings, env, storedKey);
  }

  function persistDocument() {
    if (!filePath) return;
    try {
      writeJson(filePath, document);
    } catch (error) {
      logger.warn?.(`[subscription-summary] could not save state: ${sanitizeError(error)}`);
    }
  }

  function compute(nowDate = currentDate()) {
    const summary = buildSubscriptionSummary({
      settings: getSettings() || {},
      subscriptions: getSubscriptions() || [],
      stats: getStats() || null,
      now: nowDate
    });
    const apiKey = currentKey();
    const hasOpenRouterCredential = Boolean(apiKey);
    let copy = null;
    if (hasOpenRouterCredential
      && document.copy
      && document.copy.dateKey === summary.dateKey
      && document.copy.signature === summary.signature) {
      const validation = validatePolishedSentences(document.copy.sentences, summary.items);
      if (validation.ok && validation.sentences.length === summary.items.length) {
        copy = { ...document.copy, sentences: validation.sentences };
      }
    }
    const refreshing = Boolean(activeRefreshKey && activeRefreshKey === summary.signature);
    const failedAttempt = document.attempt && document.attempt.key === summary.signature && document.attempt.status === 'failed'
      ? document.attempt : null;
    const attemptedToday = document.attempt && document.attempt.key === summary.signature
      ? document.attempt : null;
    let aiStatus;
    if (copy) aiStatus = 'ok';
    else if (refreshing) aiStatus = 'refreshing';
    else if (!hasOpenRouterCredential) aiStatus = 'noCredential';
    else if (failedAttempt) aiStatus = 'failed';
    else aiStatus = attemptedToday ? 'local' : 'pending';
    const sentences = copy ? copy.sentences.slice() : summary.sentences.slice();
    const items = summary.items.map((item, index) => ({ ...item, sentence: sentences[index] }));
    return {
      summary,
      apiKey,
      state: {
        dateKey: summary.dateKey,
        generatedAt: summary.generatedAt,
        updatedAt: nowDate.toISOString(),
        providers: summary.providers,
        items,
        sentences,
        signature: summary.signature,
        source: copy ? 'openrouter' : 'local',
        aiStatus,
        aiError: !copy && failedAttempt ? (failedAttempt.error || '') : '',
        aiRetryCount: failedAttempt ? failedAttempt.retryCount : 0,
        aiNextRetryAt: failedAttempt && failedAttempt.nextRetryAt ? failedAttempt.nextRetryAt : null,
        hasOpenRouterCredential,
        refreshing,
        copyModel: copy?.model || OPENROUTER_POLISH_MODEL,
        copyGeneratedAt: copy?.generatedAt || null
      }
    };
  }

  function serializeForPush(state) {
    const { updatedAt: _updatedAt, ...stable } = state;
    return JSON.stringify(stable);
  }

  function pushState(state) {
    const serialized = serializeForPush(state);
    if (serialized === lastPushedSerialized) return;
    lastPushedSerialized = serialized;
    try { onState(state); } catch (_) {}
  }

  function getState() {
    return compute().state;
  }

  function needsAutoRefresh(nowDate = currentDate()) {
    const apiKey = currentKey();
    if (!apiKey) return false;
    const { summary, state } = compute(nowDate);
    if (state.source === 'openrouter') return false;
    const attempt = document.attempt && document.attempt.key === summary.signature ? document.attempt : null;
    if (attempt && attempt.status === 'failed') {
      if (!attempt.nextRetryAt) return false;
      const due = Date.parse(attempt.nextRetryAt);
      return Number.isFinite(due) && nowDate.getTime() >= due;
    }
    return true;
  }

  function retryDueAt(nowDate = currentDate()) {
    if (!currentKey()) return 0;
    const { summary } = compute(nowDate);
    const attempt = document.attempt;
    if (!attempt || attempt.key !== summary.signature || attempt.status !== 'failed' || !attempt.nextRetryAt) return 0;
    const due = Date.parse(attempt.nextRetryAt);
    return Number.isFinite(due) ? due : 0;
  }

  function clearRetryTimer() {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
  }

  function scheduleRetryTimer() {
    clearRetryTimer();
    if (!started || stopped || activeRefresh) return;
    const due = retryDueAt();
    if (!due) return;
    const delay = Math.max(0, due - currentDate().getTime());
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (stopped) return;
      void Promise.resolve(ensureDaily()).catch((error) => {
        logger.warn?.(`[subscription-summary] scheduled retry failed: ${sanitizeError(error)}`);
      });
    }, delay);
    retryTimer.unref?.();
  }

  function refresh({ manual = false } = {}) {
    if (activeRefresh) return activeRefresh;
    const startedAt = currentDate();
    const before = compute(startedAt);
    // Mark the refresh before exposing the intermediate state so a concurrent
    // getState sees the spinner rather than the pre-refresh result.
    activeRefreshKey = before.summary.signature;
    activeRefresh = (async () => {
      let settledState;
      try {
        if (!before.apiKey) {
          // A manual refresh without a key is an explicit request for the
          // local result; discard any cached AI wording from an earlier key.
          if (manual && document.copy && document.copy.dateKey === before.summary.dateKey) {
            document.copy = null;
            persistDocument();
          }
        } else {
          pushState(compute(currentDate()).state);
          let failure = null;
          // The free router can pick a different upstream free model on each
          // call. Retry one invalid/empty reply before recording a failure.
          for (let attempt = 1; attempt <= 2; attempt += 1) {
            try {
              const result = await callOpenRouterChat({
                apiKey: before.apiKey,
                localSentences: before.summary.sentences,
                items: before.summary.items,
                env,
                fetch: fetchImpl,
                timeoutMs
              });
              const validation = parsePolishedSentences(result.content, before.summary.items);
              if (!validation.ok) {
                const error = new Error(`OpenRouter copy failed validation (${validation.error})`);
                error.code = 'INVALID_COPY';
                throw error;
              }
              const finished = currentDate();
              const latest = compute(finished).summary;
              // Never attach a late AI wording to a different local selection.
              // Leaving the attempt untouched makes the next daily check retry
              // for the new selection.
              if (latest.signature === before.summary.signature) {
                document.copy = {
                  dateKey: latest.dateKey,
                  signature: latest.signature,
                  sentences: validation.sentences,
                  model: result.model || OPENROUTER_POLISH_MODEL,
                  generatedAt: finished.toISOString()
                };
                document.attempt = {
                  key: latest.signature,
                  status: 'ok',
                  at: finished.toISOString(),
                  error: '',
                  retryCount: 0,
                  nextRetryAt: ''
                };
                persistDocument();
              }
              failure = null;
              break;
            } catch (error) {
              failure = error;
              if (error?.code !== 'INVALID_COPY' || attempt === 2) break;
            }
          }
          if (failure) {
            const failedAt = currentDate();
            const message = sanitizeError(failure, before.apiKey);
            const prior = document.attempt && document.attempt.key === before.summary.signature
              && document.attempt.status === 'failed' ? document.attempt : null;
            // A failed manual refresh after the fifth retry starts a fresh
            // retry budget; automatic checks never reach that state.
            const exhausted = Boolean(prior && prior.retryCount >= retryDelaysMs.length && !prior.nextRetryAt);
            const retriesUsed = !prior || (manual && exhausted) ? 0 : prior.retryCount;
            const canSchedule = retriesUsed < retryDelaysMs.length;
            const nextRetryAt = canSchedule
              ? new Date(failedAt.getTime() + retryDelaysMs[retriesUsed]).toISOString()
              : '';
            document.attempt = {
              key: before.summary.signature,
              status: 'failed',
              at: failedAt.toISOString(),
              error: message,
              // Number of automatic retry slots allocated so far, including
              // the currently scheduled retry when nextRetryAt is set.
              retryCount: canSchedule ? retriesUsed + 1 : retriesUsed,
              nextRetryAt
            };
            persistDocument();
            logger.warn?.(`[subscription-summary] OpenRouter polish failed: ${message}${nextRetryAt
              ? ` (retry ${document.attempt.retryCount}/${retryDelaysMs.length} at ${nextRetryAt})`
              : ' (no automatic retries remaining)'}`);
          }
        }
      } finally {
        activeRefresh = null;
        activeRefreshKey = '';
        scheduleRetryTimer();
        // Recompute after clearing the in-flight marker so callers and
        // listeners never stay pinned on the refreshing state.
        settledState = compute(currentDate()).state;
        pushState(settledState);
      }
      return settledState;
    })();
    return activeRefresh;
  }

  function ensureDaily() {
    if (activeRefresh) return activeRefresh;
    const nowDate = currentDate();
    const state = compute(nowDate).state;
    if (needsAutoRefresh(nowDate)) return refresh({ manual: false });
    scheduleRetryTimer();
    pushState(state);
    return Promise.resolve(state);
  }

  function notifyDataChanged() {
    if (stopped) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void ensureDaily();
    }, Math.max(0, Number(notifyDebounceMs) || 0));
    debounceTimer.unref?.();
  }

  function start() {
    if (stopped) return;
    started = true;
    scheduleRetryTimer();
    if (!initialTimer) {
      initialTimer = setTimeout(() => {
        initialTimer = null;
        void ensureDaily();
      }, Math.max(0, Number(initialDelayMs) || 0));
      initialTimer.unref?.();
    }
    if (!intervalTimer) {
      intervalTimer = setInterval(() => { void ensureDaily(); }, Math.max(250, Number(dailyCheckMs) || DEFAULT_DAILY_CHECK_MS));
      intervalTimer.unref?.();
    }
  }

  function stop() {
    stopped = true;
    started = false;
    if (debounceTimer) clearTimeout(debounceTimer);
    if (initialTimer) clearTimeout(initialTimer);
    if (intervalTimer) clearInterval(intervalTimer);
    clearRetryTimer();
    debounceTimer = null;
    initialTimer = null;
    intervalTimer = null;
  }

  function registerIpc(ipcMain) {
    ipcMain.handle('subscriptionSummary:get', () => getState());
    ipcMain.handle('subscriptionSummary:refresh', () => refresh({ manual: true }));
  }

  return {
    ensureDaily,
    getState,
    needsAutoRefresh,
    notifyDataChanged,
    refresh,
    registerIpc,
    start,
    stop
  };
}

module.exports = {
  OPENROUTER_CHAT_URL,
  OPENROUTER_POLISH_MODEL,
  RETRY_DELAYS_MS,
  SUMMARY_FILE_NAME,
  SUMMARY_KEY_FILE_NAME,
  SYSTEM_PROMPT,
  callOpenRouterChat,
  createSubscriptionSummaryService,
  emptyDocument,
  readDocument,
  readSummaryKeyFile,
  resolveOpenRouterKey,
  sanitizeError
};
