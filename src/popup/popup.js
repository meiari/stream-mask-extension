'use strict';

(function () {
  var NS = globalThis.__streamMask;
  var storage = NS.storage;

  var settings = null;
  var tab = null;
  var hostname = '';

  function $(id) {
    return document.getElementById(id);
  }

  /** 最新の設定の上に変更を当てて保存する（設定画面での変更を上書きしないように）。 */
  function change(fn) {
    return storage.update(fn).then(function (latest) {
      settings = latest;
      return latest;
    });
  }

  function currentTab() {
    return new Promise(function (resolve) {
      chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
        resolve(tabs && tabs[0] ? tabs[0] : null);
      });
    });
  }

  function hostOf(url) {
    try {
      return new URL(url).hostname;
    } catch (e) {
      return '';
    }
  }

  function bindToggle(id, key) {
    var el = $(id);
    el.checked = !!settings[key];
    el.onchange = function () {
      var v = el.checked;
      change(function (s) {
        s[key] = v;
      });
    };
  }

  function renderSiteToggle() {
    var el = $('site');
    var disabled = settings.disabledSites.some(function (h) {
      return NS.matcher.matchesDomain(h, hostname);
    });
    el.checked = !disabled;
    el.disabled = !hostname;
    el.onchange = function () {
      var on = el.checked;
      change(function (s) {
        if (on) {
          s.disabledSites = s.disabledSites.filter(function (h) {
            return !NS.matcher.matchesDomain(h, hostname);
          });
        } else if (s.disabledSites.indexOf(hostname) === -1) {
          s.disabledSites.push(hostname);
        }
      }).then(function () {
        setTimeout(renderStatus, 100);
      });
    };
  }

  /** 全フレーム（iframe を含む）の状態を集めて、件数を合計して出す。 */
  function renderStatus() {
    if (!tab) return;
    chrome.scripting.executeScript(
      {
        target: { tabId: tab.id, allFrames: true },
        // content script と同じ isolated world で走るので、その状態を読める
        func: function () {
          var ns = globalThis.__streamMask;
          return ns && typeof ns.status === 'function' ? ns.status() : null;
        }
      },
      function (results) {
        void chrome.runtime.lastError;
        var list = (results || [])
          .map(function (r) {
            return r && r.result;
          })
          .filter(Boolean);
        if (!list.length) {
          $('count').textContent = 'このページでは動作していません';
          return;
        }
        var top = list.filter(function (r) {
          return r.top;
        })[0] || list[0];
        var total = list.reduce(function (sum, r) {
          return sum + (r.count || 0);
        }, 0);
        $('count').textContent = top.active ? 'マスク ' + total + ' 箇所' : 'このページではマスクしていません';
        $('latency').textContent =
          top.blackout && top.blackout.engaged ? '表示まで ' + Math.round(top.blackout.elapsedMs) + 'ms' : '';
      }
    );
  }

  function addQuickRule(e) {
    e.preventDefault();
    var text = $('quick-text').value.trim();
    if (!text) return;
    $('quick-text').value = '';
    change(function (s) {
      s.rules.push({
        id: storage.newId(),
        text: text,
        domains: hostname ? [hostname] : [],
        caseSensitive: false,
        wholeWord: false,
        enabled: true
      });
    }).then(function () {
      $('quick-hint').textContent = hostname
        ? '「' + text + '」を ' + hostname + ' に追加しました。'
        : '追加しました。';
      setTimeout(renderStatus, 100);
    });
  }

  Promise.all([storage.get(), currentTab()]).then(function (res) {
    settings = res[0];
    tab = res[1];
    hostname = tab ? hostOf(tab.url) : '';
    $('host').textContent = hostname || '(対象外のページ)';

    bindToggle('enabled', 'enabled');
    bindToggle('blackout', 'blackout');
    bindToggle('blurAllInputs', 'blurAllInputs');
    renderSiteToggle();
    renderStatus();
  });

  $('quick').addEventListener('submit', addQuickRule);
  $('options').addEventListener('click', function () {
    chrome.runtime.openOptionsPage();
  });
  $('reload').addEventListener('click', function () {
    if (tab) chrome.tabs.reload(tab.id);
    window.close();
  });
})();
