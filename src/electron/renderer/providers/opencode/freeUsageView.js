// @ts-check
'use strict';

// Renders the OpenCode Free plan's daily per-model usage and, when the Console
// reports that the day's free allowance has stopped, the cut-off line on a
// 24-hour UTC timeline. Shared by the Limits card, the edge dock and Home.
(function expose(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.TokenMonitorOpencodeFreeUsageView = api;
})(/** @type {any} */ (typeof window !== 'undefined' ? window : globalThis), function createFreeUsageViewApi() {
  const DAY_MS = 24 * 60 * 60 * 1000;
  /** @type {Record<string, string>} */
  const FALLBACK_TEXT = {
    'limits.opencode.dailyModels': 'Today by model',
    'limits.opencode.noModelUsage': 'No model usage today',
    'limits.opencode.modelRequests': '{count} req',
    'limits.opencode.modelTokens': '{count} tokens',
    'limits.opencode.freeLimitReached': 'Daily free quota used up at {time}',
    'limits.opencode.freeLimitExhausted': 'Daily free quota used up'
  };

  /**
   * @param {string} template
   * @param {Record<string, unknown>} [params]
   * @returns {string}
   */
  function interpolate(template, params) {
    return String(template).replace(/\{(\w+)\}/g, (match, key) =>
      params && Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match);
  }

  /**
   * @param {string} key
   * @param {Record<string, unknown>} [params]
   * @returns {string}
   */
  function fallbackTranslate(key, params) {
    return interpolate(FALLBACK_TEXT[key] || key, params);
  }

  /**
   * @param {unknown} value
   * @returns {string}
   */
  function utcClockText(value) {
    const ms = Date.parse(String(value || ''));
    if (!Number.isFinite(ms)) return '';
    return `${new Date(ms).toISOString().slice(11, 16)} UTC`;
  }

  /**
   * @param {any} window
   * @returns {number}
   */
  function exhaustedPercent(window) {
    const stopped = Date.parse(String(window?.freeLimitReachedAt || ''));
    if (!Number.isFinite(stopped)) return 100;
    const reset = Date.parse(String(window?.resetsAt || ''));
    const dayEnd = Number.isFinite(reset)
      ? reset
      : (Math.floor(stopped / DAY_MS) + 1) * DAY_MS;
    const dayStart = dayEnd - DAY_MS;
    if (stopped <= dayStart) return 0;
    if (stopped >= dayEnd) return 100;
    return ((stopped - dayStart) / DAY_MS) * 100;
  }

  /**
   * @param {{ document?: any, t?: (key: string, params?: Record<string, unknown>) => string, formatCompact?: (value: number) => string }} deps
   * @param {any} window
   * @returns {any[]}
   */
  function detailNodes(deps, window) {
    const document = deps?.document || globalThis.document;
    if (!window || typeof window !== 'object' || !document?.createElement) return [];
    const t = typeof deps?.t === 'function' ? deps.t : fallbackTranslate;
    /** @type {(value: number) => string} */
    const defaultFormatCompact = (value) => String(value);
    const formatCompact = typeof deps?.formatCompact === 'function'
      ? deps.formatCompact
      : defaultFormatCompact;
    const nodes = [];

    if (Array.isArray(window.modelUsage)) {
      const section = document.createElement('div');
      section.className = 'limit-free-models';
      const title = document.createElement('div');
      title.className = 'limit-free-models-title';
      title.textContent = t('limits.opencode.dailyModels');
      section.append(title);
      const models = window.modelUsage
        .filter((/** @type {any} */ row) => row && typeof row === 'object' && row.model)
        .slice(0, 8);
      if (models.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'limit-free-empty';
        empty.textContent = t('limits.opencode.noModelUsage');
        section.append(empty);
      } else {
        for (const row of models) {
          const line = document.createElement('div');
          line.className = 'limit-free-model-row';
          const name = document.createElement('span');
          name.className = 'limit-free-model-name';
          name.textContent = String(row.model);
          const stats = document.createElement('span');
          stats.className = 'limit-free-model-stats';
          const requests = Math.max(0, Math.round(Number(row.requests) || 0));
          const tokens = Math.max(0, Number(row.tokens) || 0);
          stats.textContent = [
            t('limits.opencode.modelRequests', { count: requests }),
            t('limits.opencode.modelTokens', { count: formatCompact(tokens) })
          ].join(' · ');
          line.append(name, stats);
          section.append(line);
        }
      }
      nodes.push(section);
    }

    if (window.freeLimitReached === true) {
      const timeline = document.createElement('div');
      timeline.className = 'limit-free-timeline is-exhausted';
      const time = utcClockText(window.freeLimitReachedAt);
      const caption = time
        ? t('limits.opencode.freeLimitReached', { time })
        : t('limits.opencode.freeLimitExhausted');
      timeline.setAttribute('role', 'img');
      timeline.setAttribute('aria-label', caption);
      const track = document.createElement('div');
      track.className = 'limit-free-track';
      const line = document.createElement('span');
      line.className = 'limit-free-limit-line';
      line.setAttribute('aria-hidden', 'true');
      line.style.setProperty('left', `${exhaustedPercent(window).toFixed(2)}%`);
      track.append(line);
      const label = document.createElement('div');
      label.className = 'limit-free-limit-label';
      label.textContent = caption;
      timeline.append(track, label);
      nodes.push(timeline);
    }

    return nodes;
  }

  return { detailNodes, exhaustedPercent, utcClockText };
});
