// Open the same campaign nav panel on every other open campaign tab.
console.log('[Gem] nav-panel-sync.js loaded');

(function () {
  'use strict';

  const OPEN_RETRY_MS = 200;
  const OPEN_RETRY_LIMIT = 40;
  let openingFromSync = false;

  function isMacPlatform() {
    if (window.GEM_IS_MAC === true) return true;
    if (window.GEM_IS_MAC === false) return false;
    const platform =
      (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
    return /mac/i.test(String(platform));
  }

  function isNavPanelSyncClick(event) {
    if (!event || (typeof event.button === 'number' && event.button !== 0)) return false;
    if (event.shiftKey || event.altKey) return false;
    return isMacPlatform() ? !!event.metaKey && !event.ctrlKey : !!event.ctrlKey && !event.metaKey;
  }

  function navPanelLabel(host) {
    return String(host?.querySelector?.('.e-verticalnavitem__value')?.textContent || '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function describeNavPanel(event) {
    const tab = event.target?.closest?.('cb-vertical-tab');
    const item = event.target?.closest?.('e-verticalnav-item');
    const host = tab || item;
    if (!host) return null;
    return {
      tabId: String(tab?.id || '').trim(),
      value: String(tab?.getAttribute?.('value') || '').trim(),
      label: navPanelLabel(host),
    };
  }

  function findNavPanel(panel) {
    const menu = document.querySelector('e-verticalnav-menu');
    if (!menu || !panel) return null;
    if (panel.tabId) {
      try {
        const byId = menu.querySelector(`#${CSS.escape(panel.tabId)}`);
        if (byId) return byId;
      } catch (_) {}
    }
    const tabs = Array.from(menu.querySelectorAll('cb-vertical-tab'));
    if (panel.value) {
      const byValue = tabs.find((tab) => String(tab.getAttribute('value') || '').trim() === panel.value);
      if (byValue) return byValue;
    }
    if (panel.label) {
      return tabs.find((tab) => navPanelLabel(tab) === panel.label) || null;
    }
    return null;
  }

  function navPanelItem(tab) {
    if (!tab) return null;
    if (tab.matches?.('e-verticalnav-item')) return tab;
    return tab.querySelector?.('e-verticalnav-item') || tab;
  }

  function isNavPanelActive(tab) {
    const item = navPanelItem(tab);
    if (!item) return false;
    return item.getAttribute('status') === 'active' || !!item.querySelector('.e-verticalnavitem-active');
  }

  function clickNavPanel(tab) {
    const item = navPanelItem(tab);
    if (!item) return;
    openingFromSync = true;
    try {
      item.click();
    } finally {
      setTimeout(() => {
        openingFromSync = false;
      }, 0);
    }
  }

  function openNavPanelWhenReady(panel, attempt) {
    const tab = findNavPanel(panel);
    if (tab) {
      if (!isNavPanelActive(tab)) clickNavPanel(tab);
      return;
    }
    if (attempt >= OPEN_RETRY_LIMIT) return;
    setTimeout(() => openNavPanelWhenReady(panel, attempt + 1), OPEN_RETRY_MS);
  }

  function onNavClick(event) {
    if (openingFromSync || !isNavPanelSyncClick(event)) return;
    const panel = describeNavPanel(event);
    if (!panel || (!panel.tabId && !panel.value && !panel.label)) return;
    try {
      chrome.runtime.sendMessage({ action: 'gemBroadcastOpenNavPanel', panel });
    } catch (_) {}
  }

  function bindNav() {
    const menu = document.querySelector('e-verticalnav-menu');
    if (!menu) return false;
    if (menu._gemNavPanelSyncBound) return true;
    menu._gemNavPanelSyncBound = true;
    menu.addEventListener('click', onNavClick, true);
    return true;
  }

  function watchNav() {
    if (bindNav()) return;
    if (typeof gemDomWatchSubscribe === 'function') {
      const unsub = gemDomWatchSubscribe(() => {
        if (bindNav()) unsub();
      });
      return;
    }
    const observer = new MutationObserver(() => {
      if (bindNav()) observer.disconnect();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  if (chrome?.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg || msg.action !== 'gemOpenNavPanel') return;
      openNavPanelWhenReady(msg.panel || {}, 0);
      sendResponse({ ok: true });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', watchNav);
  } else {
    watchNav();
  }
})();
