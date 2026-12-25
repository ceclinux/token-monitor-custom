'use strict';

// OpenCode Free / Zen usage from the Console Usage Export API.
//
// The Go quota endpoint (`zen/go/v1/usage`) answers only for Go subscribers and
// returns `EntitlementError` for a Free account. Console's usage export is the
// one server-side source that covers Free: one CSV row per UTC day, member and
// model. It accepts the same Console OAuth login OpenCode stores under the
// `opencode` integration, so no extra API key is required.
//
// GET https://opencode.ai/console/api/v2/usage/export?range=7d|30d|90d

const { createOutboundFetch } = require('../../outboundFetch');
const { BROWSER_USER_AGENT } = require('../../browserUserAgent');

const USAGE_EXPORT_URL = 'https://opencode.ai/console/api/v2/usage/export';
const FREE_LIMIT_URL = 'https://opencode.ai/console/api/billing/drawer/free-limit';

function isAbortError(error, signal) {
  if (signal?.aborted) return true;
  return error?.name === 'AbortError' || error?.code === 'ABORT_ERR';
}

// Minimal RFC 4180 reader: quoted cells may hold commas, quotes (`""`) and newlines.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i += 1; } else { quoted = false; }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') { quoted = true; continue; }
    if (ch === ',') { row.push(cell); cell = ''; continue; }
    if (ch === '\r') continue;
    if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; continue; }
    cell += ch;
  }
  if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}

function positiveInt(value) {
  if (value === undefined || value === null || value === '') return 0;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

function summarizeRows(csvText, nowMs) {
  const rows = parseCsv(String(csvText || ''));
  if (rows.length < 2) return null;
  const header = rows[0].map((name) => String(name || '').trim());
  const col = (name) => header.indexOf(name);
  const dayCol = col('day');
  const reqCol = col('requests');
  const providerCol = col('provider');
  const modelCol = col('model');
  const tokenCols = ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_5m_tokens', 'cache_write_1h_tokens']
    .map(col).filter((index) => index >= 0);
  const costCol = col('cost_micro_cents');
  if (dayCol < 0 || reqCol < 0 || tokenCols.length === 0) return null;

  const today = new Date(nowMs).toISOString().slice(0, 10);
  const total = { requests: 0, tokens: 0, costMicroCents: 0 };
  const dayTotal = { day: today, requests: 0, tokens: 0, costMicroCents: 0 };
  const todayModels = new Map();
  const dayTotals = new Map();
  let hasDay = false;
  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row || row.length <= dayCol) continue;
    const day = String(row[dayCol] || '').trim();
    if (!day) continue;
    hasDay = true;
    let tokens = 0;
    for (const index of tokenCols) tokens += positiveInt(row[index]);
    const requests = positiveInt(row[reqCol]);
    const cost = costCol >= 0 ? positiveInt(row[costCol]) : 0;
    total.requests += requests;
    total.tokens += tokens;
    total.costMicroCents += cost;
    const daily = dayTotals.get(day) || { day, requests: 0, tokens: 0 };
    daily.requests += requests;
    daily.tokens += tokens;
    dayTotals.set(day, daily);
    if (day === today) {
      dayTotal.requests += requests;
      dayTotal.tokens += tokens;
      dayTotal.costMicroCents += cost;
      const provider = providerCol >= 0 ? String(row[providerCol] || '').trim() : '';
      const model = modelCol >= 0 ? String(row[modelCol] || '').trim() : '';
      const name = model && provider && !model.startsWith(`${provider}/`) ? `${provider}/${model}` : (model || provider);
      if (name) {
        const entry = todayModels.get(name) || { model: name, requests: 0, tokens: 0 };
        entry.requests += requests;
        entry.tokens += tokens;
        todayModels.set(name, entry);
      }
    }
  }
  if (!hasDay) return null;
  dayTotal.models = [...todayModels.values()].sort((a, b) =>
    b.tokens - a.tokens || b.requests - a.requests || a.model.localeCompare(b.model));
  const daily = [...dayTotals.values()].sort((a, b) => a.day.localeCompare(b.day));
  return { today: dayTotal, sevenDay: total, daily };
}

function compact(value) {
  const n = Number(value) || 0;
  if (n >= 1e9) return `${(n / 1e9).toFixed(1).replace(/\.0$/, '')}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}K`;
  return String(Math.round(n));
}

// The usage export bills one row per UTC day, so the day's counter turns over
// at the next 00:00 UTC — the boundary OpenCode's Console reports as "today".
const DAY_MS = 24 * 60 * 60 * 1000;

function nextUtcMidnightMs(nowMs = Date.now()) {
  return (Math.floor(Number(nowMs) / DAY_MS) + 1) * DAY_MS;
}

function normalizeStoppedAt(value) {
  if (value === null || value === undefined || value === '') return '';
  let ms;
  if (typeof value === 'number') {
    ms = value < 20_000_000_000 ? value * 1000 : value;
  } else {
    const raw = String(value).trim();
    if (!raw) return '';
    if (/^\d+(?:\.\d+)?$/.test(raw)) {
      const numeric = Number(raw);
      ms = numeric < 20_000_000_000 ? numeric * 1000 : numeric;
    } else {
      ms = Date.parse(raw);
    }
  }
  return Number.isFinite(ms) ? new Date(ms).toISOString() : '';
}

function buildFreeUsageWindows(summary, nowMs = Date.now(), freeLimit = null) {
  if (!summary) return [];
  const { today, sevenDay } = summary;
  const requests = today.requests;
  const range = `7d ${compact(sevenDay.tokens)} tokens`;
  const stoppedAt = normalizeStoppedAt(freeLimit?.stoppedAt ?? freeLimit?.freeLimitReachedAt);
  const reached = freeLimit?.reached === true || Boolean(freeLimit?.stoppedAt) || Boolean(stoppedAt);
  return [{
    kind: 'daily',
    label: 'Free usage',
    used: today.tokens,
    showMeter: false,
    windowMinutes: 1440,
    resetsAt: new Date(nextUtcMidnightMs(nowMs)).toISOString(),
    resetDescription: `Today · ${requests} ${requests === 1 ? 'request' : 'requests'} · ${range}`,
    modelUsage: Array.isArray(today.models) ? today.models : [],
    dailyUsage: Array.isArray(summary.daily) ? summary.daily : [],
    ...(reached ? { freeLimitReached: true } : {}),
    ...(stoppedAt ? { freeLimitReachedAt: stoppedAt } : {})
  }];
}

async function fetchFreeLimitStoppedAt(fetchFn, access, deps) {
  let response;
  try {
    response = await fetchFn(FREE_LIMIT_URL, {
      headers: {
        Authorization: `Bearer ${access}`,
        Accept: 'application/json',
        'User-Agent': BROWSER_USER_AGENT
      },
      credentials: 'omit',
      redirect: 'error',
      signal: deps.signal
    });
  } catch {
    return null;
  }
  if (Number(response?.status) !== 200) return null;
  try {
    const data = await response.json();
    const value = data?.stoppedAt;
    return value === null || value === undefined || value === '' ? null : value;
  } catch {
    return null;
  }
}

async function fetchFreeUsage(oauth, deps = {}) {
  if (!oauth || typeof oauth.access !== 'string' || !oauth.access) {
    return { status: 'notConfigured', windows: [], identity: '' };
  }
  const { access, expires, identity } = oauth;
  const nowMs = (deps.now || Date.now)();
  deps.signal?.throwIfAborted();
  if (Number.isFinite(expires) && expires !== 0 && expires <= nowMs) {
    return { status: 'unauthorized', windows: [], identity };
  }
  const fetchFn = createOutboundFetch(deps.env || process.env, deps);
  const limitPromise = fetchFreeLimitStoppedAt(fetchFn, access, deps);
  let response;
  try {
    response = await fetchFn(`${USAGE_EXPORT_URL}?range=7d`, {
      headers: {
        Authorization: `Bearer ${access}`,
        Accept: 'text/csv',
        'User-Agent': BROWSER_USER_AGENT
      },
      credentials: 'omit',
      redirect: 'error',
      signal: deps.signal
    });
  } catch (error) {
    if (isAbortError(error, deps.signal)) throw error;
    return { status: 'unavailable', windows: [], identity };
  }
  const code = Number(response?.status) || 0;
  if (code === 401) return { status: 'unauthorized', windows: [], identity };
  if (code === 429) return { status: 'sourceRateLimited', windows: [], identity };
  if (code !== 200) return { status: 'unavailable', windows: [], identity };
  let text;
  try {
    text = await response.text();
  } catch (error) {
    if (isAbortError(error, deps.signal)) throw error;
    return { status: 'unavailable', windows: [], identity };
  }
  const summary = summarizeRows(text, nowMs);
  const stoppedAt = await limitPromise;
  deps.signal?.throwIfAborted();
  const windows = buildFreeUsageWindows(summary, nowMs, stoppedAt ? { stoppedAt } : null);
  if (windows.length === 0) return { status: 'notConfigured', windows: [], identity };
  return {
    status: 'ok',
    windows,
    identity,
    summary,
    ...(stoppedAt ? { stoppedAt } : {})
  };
}

module.exports = {
  USAGE_EXPORT_URL,
  FREE_LIMIT_URL,
  parseCsv,
  summarizeRows,
  normalizeStoppedAt,
  nextUtcMidnightMs,
  buildFreeUsageWindows,
  fetchFreeUsage
};
