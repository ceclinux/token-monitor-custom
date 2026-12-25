'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { mapCodexRateLimitsToProvider } = require('../../src/shared/limits/collector');
const { matchProviderAccount } = require('../../src/shared/subscriptionDisplay');
const { buildSubscriptionSummary } = require('../../src/shared/subscriptionSummary');

function businessProvider(planType = 'team') {
  return mapCodexRateLimitsToProvider({
    planType,
    rateLimit: {
      primary_window: {
        used_percent: 0,
        limit_window_seconds: 18000,
        reset_at: '2026-06-01T05:00:00Z'
      },
      secondary_window: {
        used_percent: 0,
        limit_window_seconds: 604800,
        reset_at: '2026-06-08T00:00:00Z'
      }
    }
  }, { updatedAt: '2026-06-01T00:00:00Z' });
}

test('Codex labels the Business workspace reported as team or business as Business', () => {
  assert.equal(businessProvider('team').accountLabel, 'Business');
  assert.equal(businessProvider('teams').accountLabel, 'Business');
  assert.equal(businessProvider('business').accountLabel, 'Business');
});

test('Subscription summary treats a Business Codex workspace as paid access', () => {
  const row = businessProvider('team');
  const summary = buildSubscriptionSummary({
    settings: { limitProviders: ['codex'] },
    stats: { limits: { providers: [row] } },
    now: new Date('2026-06-01T00:00:00Z')
  });
  assert.equal(summary.providers.includes('codex'), true);
  assert.equal(summary.items[0].provider, 'codex');
  assert.equal(summary.items[0].sourceLabel, 'ChatGPT Business');
});

test('Codex workspace subscriptions do not bind across workspaces with the same email', () => {
  const business = {
    provider: 'codex',
    accountKey: 'sha256:business-workspace',
    accountEmail: 'member@example.com'
  };
  const personal = { ...business, accountKey: 'sha256:personal-workspace' };
  const expiredPlus = {
    provider: 'codex',
    kind: 'subscription',
    planName: 'Plus',
    endDate: '2026-12-21',
    bindingMode: 'account',
    binding: {
      accountKey: 'sha256:personal-workspace',
      accountEmail: 'member@example.com'
    }
  };

  assert.equal(matchProviderAccount(expiredPlus, [business]), null);
  assert.equal(matchProviderAccount(expiredPlus, [business, personal]), personal);
});
