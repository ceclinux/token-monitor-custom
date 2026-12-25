'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { MESSAGES, translate } = require('../../src/electron/renderer/i18n');

const root = path.resolve(__dirname, '../..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

test('the subscription summary panel sits inside the TOTAL TOKENS panel with manual refresh markup', () => {
  const html = read('src/electron/renderer/index.html');
  const start = html.indexOf('<section class="total-panel">');
  const end = html.indexOf('</section>', start);
  assert.ok(start >= 0 && end > start);
  const panel = html.slice(start, end);
  assert.match(panel, /<aside id="subscriptionSummaryPanel" class="subscription-summary hidden" aria-label="Subscription model summary">/);
  assert.match(panel, /id="subscriptionSummaryStatus"/);
  assert.match(panel, /<button id="subscriptionSummaryRefresh" class="subscription-summary-refresh" type="button" aria-label="Refresh subscription model summary" data-i18n-aria-label="summary\.refresh">/);
  assert.match(panel, /id="subscriptionSummaryList" class="subscription-summary-list" role="list"/);
  assert.ok(panel.indexOf('id="subscriptionSummaryPanel"') > panel.indexOf('class="total-cost-row"'));
});

test('the summary layout stays to the right of the token total and collapses in compact height', () => {
  const css = read('src/electron/renderer/styles.css');
  assert.match(css, /\.total-panel:has\(> \.subscription-summary:not\(\.hidden\)\)\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0, max-content\) minmax\(0, 1fr\);/);
  assert.match(css, /\.subscription-summary\s*\{[\s\S]*?grid-column:\s*2;[\s\S]*?grid-row:\s*1 \/ span 3;/);
  assert.match(css, /\.subscription-summary\.limit-detail-tooltip-wrap\s*\{[\s\S]*?width:\s*auto;[\s\S]*?height:\s*auto;/);
  assert.match(css, /@media \(max-height: 200px\)\s*\{[\s\S]*?\.subscription-summary\s*\{\s*display:\s*none;\s*\}/);
  assert.match(css, /\.subscription-summary-refresh\.is-refreshing \.subscription-summary-refresh-icon/);
  assert.match(css, /\.subscription-summary \.limit-detail-tooltip-full/);
});

test('the main process wires the summary service lifecycle, IPC and data-change notifications', () => {
  const main = read('src/electron/main.js');
  assert.match(main, /const \{ createSubscriptionSummaryService \} = require\('\.\/subscriptionSummaryService'\);/);
  assert.match(main, /subscriptionSummaryService = createSubscriptionSummaryService\(\{[\s\S]*?getSettings: \(\) => settings,[\s\S]*?getSubscriptions: \(\) => effectiveSubscriptions\(\),[\s\S]*?getStats: \(\) => latestStats,[\s\S]*?onState: \(state\) => sendMainWindowEvent\('subscriptionSummary:push', state\)/);
  assert.match(main, /subscriptionSummaryService\.start\(\);/);
  assert.match(main, /subscriptionSummaryService\?\.registerIpc\(ipcMain\);/);
  assert.match(main, /subscriptionSummaryService\?\.stop\(\);/);
  assert.match(main, /function pushSettingsToRenderer\(\) \{[\s\S]*?subscriptionSummaryService\?\.notifyDataChanged\(\);/);
  assert.match(main, /function sendPush\([\s\S]*?subscriptionSummaryService\?\.notifyDataChanged\(\);/);
});

test('preload and renderer expose pull, manual refresh, and push wiring for the summary', () => {
  const preload = read('src/electron/preload.js');
  assert.match(preload, /subscriptionSummary: \{[\s\S]*?get: \(\) => ipcRenderer\.invoke\('subscriptionSummary:get'\),[\s\S]*?refresh: \(\) => ipcRenderer\.invoke\('subscriptionSummary:refresh'\),[\s\S]*?ipcRenderer\.on\('subscriptionSummary:push', listener\)/);
  const app = read('src/electron/renderer/app.js');
  assert.match(app, /state\.subscriptionSummary = null;/);
  assert.match(app, /function renderSubscriptionSummary\(\)/);
  assert.match(app, /function refreshSubscriptionSummary\(\{ manual = false \} = \{\}\)/);
  assert.match(app, /api\.refresh\(\)/);
  assert.match(app, /window\.tokenMonitor\.subscriptionSummary\?\.onState\?\.\(\(next\) => \{/);
  assert.match(app, /els\.subscriptionSummaryRefresh\?\.addEventListener\('click'/);
  assert.match(app, /void refreshSubscriptionSummary\(\);/);
});

test('every locale defines the summary copy with placeholder parity', () => {
  const keys = Object.keys(MESSAGES.en).filter((key) => key.startsWith('summary.'));
  assert.ok(keys.length >= 18);
  for (const locale of Object.keys(MESSAGES)) {
    for (const key of keys) {
      assert.equal(typeof MESSAGES[locale][key], 'string', `${locale} ${key}`);
      assert.ok(MESSAGES[locale][key].trim(), `${locale} ${key}`);
      const placeholders = (value) => [...value.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((match) => match[1]).sort();
      assert.deepEqual(placeholders(MESSAGES[locale][key]), placeholders(MESSAGES.en[key]), `${locale} ${key}`);
    }
  }
  assert.equal(translate('zh-CN', 'summary.item.fastest'), '最快');
  assert.equal(translate('zh-CN', 'summary.item.richestRemaining'), '剩余最多');
  assert.equal(translate('zh-TW', 'summary.item.richestRemaining'), '剩餘最多');
  assert.equal(translate('zh-CN', 'summary.source', { provider: 'Google AI Pro' }), '来自 Google AI Pro');
  assert.equal(translate('zh-CN', 'summary.hint.failed', { error: 'timeout' }), 'OpenRouter 文案润色失败，已保留本地规则结果。timeout');
  assert.equal(translate('en', 'summary.hint.noCredential').includes('OpenRouter API key'), true);
});
