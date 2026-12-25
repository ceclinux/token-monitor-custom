'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { detailNodes, exhaustedPercent, utcClockText } = require('../../src/electron/renderer/providers/opencode/freeUsageView');
const { translate } = require('../../src/electron/renderer/i18n');

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.attributes = {};
    this.style = { setProperty(name, value) { this[name] = value; } };
    this.textContent = '';
    this.classNames = new Set();
    this.classList = {
      add: (...names) => names.forEach((name) => this.classNames.add(name)),
      contains: (name) => this.classNames.has(name)
    };
  }

  get className() { return [...this.classNames].join(' '); }
  set className(value) { this.classNames = new Set(String(value).split(' ').filter(Boolean)); }
  append(...children) { this.children.push(...children.filter(Boolean)); }
  setAttribute(name, value) { this.attributes[name] = value; }
  getAttribute(name) { return this.attributes[name] ?? null; }

  *walk() {
    yield this;
    for (const child of this.children) {
      if (child instanceof FakeElement) yield* child.walk();
    }
  }

  find(className) {
    return [...this.walk()].find((node) => node.classNames.has(className)) || null;
  }

  all(className) {
    return [...this.walk()].filter((node) => node.classNames.has(className));
  }
}

function fakeDocument() {
  return { createElement: (tagName) => new FakeElement(tagName) };
}

const WINDOW = {
  kind: 'daily',
  label: 'Free usage',
  showMeter: false,
  used: 4350,
  resetsAt: '2026-12-26T00:00:00.000Z',
  modelUsage: [
    { model: 'opencode/deepseek-v4.1-flash-free', requests: 12, tokens: 4350 },
    { model: 'opencode/another-free', requests: 2, tokens: 100 }
  ],
  freeLimitReached: true,
  freeLimitReachedAt: '2026-12-25T10:05:45.000Z'
};

test('detailNodes lists today model usage and labels the quota cut-off', () => {
  const nodes = detailNodes({
    document: fakeDocument(),
    t: (key, params) => translate('zh-CN', key, params),
    formatCompact: (value) => `${value}`
  }, WINDOW);
  assert.equal(nodes.length, 2);
  const models = nodes[0];
  assert.ok(models.classList.contains('limit-free-models'));
  assert.equal(models.find('limit-free-models-title').textContent, '今日模型使用');
  const rows = models.all('limit-free-model-row');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].find('limit-free-model-name').textContent, 'opencode/deepseek-v4.1-flash-free');
  assert.equal(rows[0].find('limit-free-model-stats').textContent, '12 次 · 4350 tokens');
  assert.equal(rows[1].find('limit-free-model-stats').textContent, '2 次 · 100 tokens');

  const timeline = nodes[1];
  assert.ok(timeline.classList.contains('limit-free-timeline'));
  assert.ok(timeline.classList.contains('is-exhausted'));
  const line = timeline.find('limit-free-limit-line');
  assert.equal(line.style.left, '42.07%');
  assert.equal(timeline.find('limit-free-limit-label').textContent, '当日免费额度已用完 · 10:05 UTC');
  assert.equal(timeline.getAttribute('aria-label'), '当日免费额度已用完 · 10:05 UTC');
});

test('detailNodes draws no cut-off line while the day is still available', () => {
  const nodes = detailNodes({
    document: fakeDocument(),
    t: (key, params) => translate('en', key, params),
    formatCompact: (value) => `${value}`
  }, { ...WINDOW, freeLimitReached: false, freeLimitReachedAt: undefined });
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0].classList.contains('limit-free-models'), true);
});

test('detailNodes shows an empty model note and a line at day end without a timestamp', () => {
  const nodes = detailNodes({
    document: fakeDocument(),
    t: (key, params) => translate('en', key, params),
    formatCompact: (value) => `${value}`
  }, { ...WINDOW, modelUsage: [], freeLimitReachedAt: undefined });
  assert.equal(nodes[0].find('limit-free-empty').textContent, 'No model usage today');
  assert.equal(nodes[1].find('limit-free-limit-line').style.left, '100.00%');
  assert.equal(nodes[1].find('limit-free-limit-label').textContent, 'Daily free quota used up');
});

test('exhaustion line clamps to the UTC day and formats the clock', () => {
  assert.equal(exhaustedPercent({ ...WINDOW, freeLimitReachedAt: '2026-12-25T00:00:00.000Z' }), 0);
  assert.equal(exhaustedPercent({ ...WINDOW, freeLimitReachedAt: '2026-12-25T23:59:59.000Z' }) > 99, true);
  assert.equal(utcClockText('2026-12-25T10:05:45.000Z'), '10:05 UTC');
  assert.equal(utcClockText('nonsense'), '');
});

test('OpenCode windows renderer appends the per-model list and cut-off line under the free window', () => {
  const document = fakeDocument();
  const createWindows = require('../../src/electron/renderer/providers/opencode/windows');
  const windows = createWindows({
    document,
    t: (key, params) => translate('en', key, params),
    formatCompact: (value) => `${value}`,
    windowForKind: () => null,
    isCreditsWindow: () => false,
    limitWindowNode: () => {
      const node = new FakeElement('div');
      node.className = 'limit-window';
      return node;
    },
    providerWindowLabel: () => 'Free usage',
    creditsAmount: () => null,
    optionalFiniteNumber: (value) => Number.isFinite(Number(value)) ? Number(value) : null,
    formatLimitAmount: (value) => String(value),
    tagUsageItem: (node) => node
  });
  const container = new FakeElement('div');
  container.className = 'limit-windows';
  windows.renderWindows({
    provider: 'opencode',
    accountLabel: 'Free',
    planLabel: 'Free',
    windows: [{ ...WINDOW, productId: 'free', label: 'Free usage', used: 4350 }]
  }, '#fff', container);
  assert.ok(container.find('limit-free-models'));
  assert.ok(container.find('limit-free-timeline'));
  assert.equal(container.all('limit-free-model-row').length, 2);
  assert.equal(container.find('limit-free-limit-label').textContent, 'Daily free quota used up at 10:05 UTC');
});
