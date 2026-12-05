/*
 * service worker。
 *  - 初回インストール時に免責を出す（何ができないかを先に読んでもらう）
 *  - content script から届くマスク件数をバッジに出す
 *  - 確実性重視モードの blackout.js を、設定に合わせて動的に登録・解除する
 */
'use strict';

importScripts('common/normalize.js', 'common/patterns.js', 'common/matcher.js', 'common/storage.js');

var NS = globalThis.__streamMask;
var BLACKOUT_ID = 'stream-mask-blackout';

chrome.runtime.onInstalled.addListener(function (details) {
  if (details.reason === 'install') {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html#welcome') });
  }
  syncBlackout();
});

chrome.runtime.onStartup.addListener(syncBlackout);

chrome.storage.onChanged.addListener(function (changes, area) {
  if (area === 'local' && changes[NS.storage.KEY]) syncBlackout();
});

chrome.action.setBadgeBackgroundColor({ color: '#b3261e' });

// タブごと・フレームごとの件数。バッジには iframe の分も合計して出す
var tabCounts = {};

chrome.runtime.onMessage.addListener(function (msg, sender) {
  if (!msg || msg.type !== 'stream-mask:count') return;
  var tabId = sender.tab && sender.tab.id;
  if (typeof tabId !== 'number') return;
  var frames = tabCounts[tabId] || (tabCounts[tabId] = {});
  frames[sender.frameId || 0] = msg.count || 0;
  var total = 0;
  for (var k in frames) total += frames[k];
  chrome.action.setBadgeText({
    tabId: tabId,
    text: total > 0 ? (total > 99 ? '99+' : String(total)) : ''
  });
});

// タブが移動したらバッジを消す（前のページの件数が残らないように）
chrome.tabs.onUpdated.addListener(function (tabId, changeInfo) {
  if (changeInfo.status === 'loading') {
    delete tabCounts[tabId];
    chrome.action.setBadgeText({ tabId: tabId, text: '' });
  }
});

chrome.tabs.onRemoved.addListener(function (tabId) {
  delete tabCounts[tabId];
});

/** 無効化したサイトの指定を、content script の excludeMatches 用のパターンにする。 */
function excludePatterns(sites) {
  var out = [];
  (sites || []).forEach(function (raw) {
    var host = String(raw || '').trim().toLowerCase().replace(/\.$/, '');
    if (!host || host === '*') return;
    if (!/^(\*\.)?[a-z0-9.-]+$/.test(host)) return;
    if (host.indexOf('*.') === 0) {
      out.push('*://' + host + '/*');
    } else {
      out.push('*://' + host + '/*', '*://*.' + host + '/*');
    }
  });
  return out;
}

/*
 * 登録の更新は直列にする。unregister と register が別の呼び出しと交互に走ると
 * 「同じ id が既にある」で失敗するため。
 */
var chain = Promise.resolve();

function syncBlackout() {
  chain = chain.then(doSync, doSync);
  return chain;
}

function doSync() {
  return NS.storage.get().then(function (s) {
    var excludeAll = !s.enabled || !s.blackout;
    return chrome.scripting
      .getRegisteredContentScripts({ ids: [BLACKOUT_ID] })
      .then(function (list) {
        if (list && list.length) return chrome.scripting.unregisterContentScripts({ ids: [BLACKOUT_ID] });
      })
      .then(function () {
        if (excludeAll) return;
        var base = {
          id: BLACKOUT_ID,
          matches: ['<all_urls>'],
          js: ['src/content/blackout.js'],
          runAt: 'document_start',
          allFrames: true,
          persistAcrossSessions: true
        };
        var excludes = excludePatterns(s.disabledSites);
        if (excludes.length) base.excludeMatches = excludes;
        var full = Object.assign({}, base, { matchOriginAsFallback: true });
        return chrome.scripting.registerContentScripts([full]).catch(function () {
          // 古い Chrome で matchOriginAsFallback が使えない場合、あるいは除外パターンが不正な場合
          return chrome.scripting.registerContentScripts([base]).catch(function () {
            delete base.excludeMatches;
            return chrome.scripting.registerContentScripts([base]);
          });
        });
      });
  }).catch(function (e) {
    console.warn('[stream-mask] blackout の登録に失敗しました', e);
  });
}
