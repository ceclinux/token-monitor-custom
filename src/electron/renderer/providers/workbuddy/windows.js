// @ts-check
'use strict';

/** @param {any} root @param {any} factory */
(function expose(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  if (root) (root.TokenMonitorProviderWindows ||= {}).workbuddy = factory;
})(/** @type {any} */ (typeof window !== 'undefined' ? window : globalThis), /** @param {Record<string, any>} deps */ function createWindows(deps) {
  const { windowForKind, creditsBalanceValue, limitWindowNode, tagUsageItem, usageItems, providerSpendNode, settings, presentationApi, subscriptionAccounts, renderProviderWindows, optionalFiniteNumber, t } = deps;

  /** @param {any} checkin @returns {any} */ function activeCheckin(checkin) {
    return checkin && checkin.active === true && checkin.todayCheckedIn === false ? checkin : null;
  }

  /** @param {any[]} providers @returns {any} */ function mergeWorkbuddyCheckins(providers) {
    const reminders = (providers || []).map(/** @param {any} provider @returns {any} */ (provider) => activeCheckin(provider?.checkin))
      .filter(Boolean);
    if (reminders.length === 0) return null;
    if (reminders.length === 1) return reminders[0];
    const amounts = reminders.map(/** @param {any} reminder @returns {any} */ (reminder) => optionalFiniteNumber(reminder.credits));
    const credits = amounts.every(/** @param {any} value @returns {boolean} */ (value) => value !== null && value >= 0)
      ? amounts.reduce(/** @param {number} total @param {number} value @returns {number} */ (total, value) => total + value, 0)
      : null;
    const resetTimes = reminders.map(/** @param {any} reminder @returns {string} */ (reminder) => String(reminder.resetsAt || ''))
      .filter(Boolean).sort();
    return {
      active: true,
      todayCheckedIn: false,
      ...(credits !== null ? { credits } : {}),
      resetsAt: resetTimes[0] || ''
    };
  }

  /** @param {any} checkin @returns {string} */ function checkinSummary(checkin) {
    const credits = optionalFiniteNumber(checkin?.credits);
    return credits !== null && credits > 0
      ? t('limits.workbuddy.checkinAvailable', { credits: String(credits) })
      : t('limits.workbuddy.checkinReady');
  }

  /** @param {any} provider @param {any} color @returns {any} */ function checkinNode(provider, color) {
    const checkin = activeCheckin(provider?.checkin);
    if (!checkin) return null;
    const label = t('limits.workbuddy.checkin');
    const node = limitWindowNode(
      label,
      { kind: 'checkin', label, showMeter: false, resetsAt: checkin.resetsAt || '' },
      color,
      1,
      checkinSummary(checkin)
    );
    // A reminder is not a meter row, so it stays out of the hideable rows list.
    tagUsageItem(node, '', '');
    if (node) node.classList.add('limit-window-wide', 'limit-window-checkin');
    return node;
  }

  /** @param {any} provider @param {any} color @param {any} windows @returns {any} */ function renderWindows(provider, color, windows) {
    const credits = windowForKind(provider, 'billing');
    const balance = provider.balance || null;
    const value = creditsBalanceValue(provider, credits);
    if (credits && value) {
      const displayWindow = {
        ...credits,
        label: credits.label || 'Credits'
      };
      const node = limitWindowNode(
        displayWindow.label,
        displayWindow,
        color,
        0.95,
        value
      );
      tagUsageItem(node, usageItems.limitUsageItemId(credits), displayWindow.label);
      node.classList.add('limit-window-wide');
      if (!displayWindow.resetsAt && !displayWindow.resetDescription) {
        node.classList.add('limit-window-no-reset');
      }
      windows.append(node);
      const spendNode = providerSpendNode(balance);
      if (spendNode) windows.append(spendNode);
    }
    const reminder = checkinNode(provider, color);
    if (reminder) windows.append(reminder);
  }

  /** @param {any} providers @returns {any} */ function workbuddyCombinedProvider(providers) {
    if (settings()?.workbuddyQuotaTotalEnabled !== true) return null;
    const windows = presentationApi.workbuddyCreditTotals(providers);
    if (!windows || windows.length !== 1 || windows[0].currency !== 'CREDITS') return null;
    const first = providers[0];
    const remaining = windows[0].remaining;
    const tranches = providers.flatMap(/** @param {any} provider @returns {any[]} */ (provider) => (
      Array.isArray(provider?.balance?.tranches) ? provider.balance.tranches : []
    ));
    const expiryTimes = [
      ...providers.map(/** @param {any} provider @returns {string} */ (provider) => provider?.balance?.expiresAt || ''),
      ...tranches.map(/** @param {any} tranche @returns {string} */ (tranche) => tranche?.expiresAt || '')
    ].map(/** @param {string} value @returns {number} */ (value) => Date.parse(value))
      .filter(/** @param {number} value @returns {boolean} */ (value) => Number.isFinite(value) && value > Date.now())
      .sort(/** @param {number} a @param {number} b @returns {number} */ (a, b) => a - b);
    const expiresAt = expiryTimes.length > 0 ? new Date(expiryTimes[0]).toISOString() : '';
    const { checkin: _firstCheckin, ...firstBase } = first;
    const checkin = mergeWorkbuddyCheckins(providers);
    return {
      ...firstBase, accountKey: '', accountName: '', accountEmail: '', accountLabel: '',
      accountGroup: true, groupAccounts: providers,
      updatedAt: providers.map(/** @param {any} provider @returns {any} */ (provider) => provider.updatedAt || '').sort()[0],
      windows,
      ...(checkin ? { checkin } : {}),
      balance: {
        amount: remaining,
        currency: 'CREDITS',
        ...(expiresAt ? { expiresAt } : {}),
        ...(tranches.length > 0 ? { tranches } : {})
      }
    };
  }

  /** @param {any} providers @returns {any} */ function collapseWorkbuddyAccounts(providers) {
    const accounts = providers.filter(/** @param {any} provider @returns {any} */ (provider) => provider.provider === 'workbuddy');
    const combined = workbuddyCombinedProvider(accounts);
    if (!combined) return providers;
    let inserted = false;
    return providers.flatMap(/** @param {any} provider @returns {any} */ (provider) => {
      if (provider.provider !== 'workbuddy') return [provider];
      if (inserted) return [];
      inserted = true;
      return [combined];
    });
  }

  const rowPolicy = /** @param {any} provider @param {any} color @param {any} options2 @returns {any} */ (provider, color, { grouped }) => ({
    options: grouped ? { showIcon: false } : {}
  });

  /** @param {any} row @param {any} accountList @param {any} providers @param {any} color @returns {any} */ function decorateGroup(row, accountList, providers, color) {
    // Dock visibility/reporting filters may omit a failed or unlimited
    // sibling. A total is eligible only when this group covers the complete
    // known identity pool supplied beside the drawn rows.
    const known = subscriptionAccounts().filter(/** @param {any} account @returns {any} */ (account) => account?.provider === 'workbuddy'
        && !presentationApi.isWorkbuddyPlaceholder(account));
    const drawnKeys = new Set(providers.map(/** @param {any} account @returns {any} */ (account) => account.accountKey));
    const complete = known.every(/** @param {any} account @returns {any} */ (account) => account.accountKey && drawnKeys.has(account.accountKey));
    const combined = complete ? workbuddyCombinedProvider(providers) : null;
    if (combined) {
      // The account rows below carry each account's own claim reminder, so the
      // group's total-credits header leaves it out instead of repeating it.
      const { checkin: _combinedCheckin, ...header } = combined;
      row.insertBefore(renderProviderWindows(header, color), accountList);
    }
  }

  return { renderWindows, workbuddyCombinedProvider, collapseWorkbuddyAccounts, rowPolicy, decorateGroup };
});
