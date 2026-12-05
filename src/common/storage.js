/*
 * 設定の読み書き。
 *
 * chrome.storage.sync ではなく local を使う。ルールに入るのは本名・住所・メールといった
 * 最も秘匿すべき文字列そのものであり、それを Google アカウント経由で同期させるべきではない。
 * （同期すると、この拡張を入れた他の端末すべてに平文で配られることになる）
 */
(function (factory) {
  'use strict';
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  var g = typeof globalThis !== 'undefined' ? globalThis : this;
  (g.__streamMask || (g.__streamMask = {})).storage = api;
})(function () {
  'use strict';

  var patternsApi =
    typeof globalThis !== 'undefined' && globalThis.__streamMask && globalThis.__streamMask.patterns;

  var KEY = 'settings';

  function defaults() {
    return {
      version: 1,
      // 拡張全体の ON/OFF
      enabled: true,
      // 確実性重視モード: 処理が終わるまでページを隠す
      blackout: true,
      // 隠しっぱなしを防ぐ保険。これを過ぎたら無条件で表示する
      blackoutTimeoutMs: 3000,
      // 入力欄を中身に関係なくすべてぼかす（配信中の保険）
      blurAllInputs: false,
      // タブ名（document.title）もマスクする
      maskTitle: true,
      // href がヒットしたリンクを無効化する。ホバー時にステータスバーへ URL が出るのを防ぐが、
      // リンクが機能しなくなるため既定は off
      neutralizeLinks: false,
      // このホストでは動かさない（popup から切り替える）
      disabledSites: [],
      patterns: patternsApi ? patternsApi.defaultPatternSettings() : {},
      // { id, text, domains: [], caseSensitive, wholeWord, enabled }
      rules: []
    };
  }

  function normalize(raw) {
    var d = defaults();
    if (!raw || typeof raw !== 'object') return d;
    var out = d;
    for (var k in d) {
      if (!Object.prototype.hasOwnProperty.call(d, k)) continue;
      if (Object.prototype.hasOwnProperty.call(raw, k) && raw[k] !== undefined && raw[k] !== null) {
        out[k] = raw[k];
      }
    }
    if (!Array.isArray(out.rules)) out.rules = [];
    if (!Array.isArray(out.disabledSites)) out.disabledSites = [];
    if (!out.patterns || typeof out.patterns !== 'object') out.patterns = d.patterns;
    out.rules = out.rules
      .filter(function (r) {
        return r && typeof r.text === 'string' && r.text.length > 0;
      })
      .map(function (r) {
        return {
          id: r.id || newId(),
          text: r.text,
          domains: Array.isArray(r.domains) ? r.domains.filter(Boolean) : [],
          caseSensitive: !!r.caseSensitive,
          wholeWord: !!r.wholeWord,
          enabled: r.enabled !== false
        };
      });
    return out;
  }

  function newId() {
    return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function get() {
    return new Promise(function (resolve) {
      try {
        chrome.storage.local.get(KEY, function (res) {
          if (chrome.runtime.lastError) {
            resolve(defaults());
            return;
          }
          resolve(normalize(res && res[KEY]));
        });
      } catch (e) {
        resolve(defaults());
      }
    });
  }

  function set(settings) {
    return new Promise(function (resolve, reject) {
      var payload = {};
      payload[KEY] = settings;
      chrome.storage.local.set(payload, function () {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve();
      });
    });
  }

  /**
   * 最新の設定を読み、fn で書き換えてから保存する。
   * 設定画面とポップアップが同時に開いていても、相手の変更を古い値で上書きしないように
   * 「手元に持っている設定を丸ごと書き戻す」ことはせず、必ずこれを通す。
   * @param {function(Object): (void|false)} fn false を返すと保存しない
   */
  function update(fn) {
    return get().then(function (s) {
      if (fn(s) === false) return s;
      return set(s).then(function () {
        return s;
      });
    });
  }

  function onChange(cb) {
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area !== 'local' || !changes[KEY]) return;
      cb(normalize(changes[KEY].newValue));
    });
  }

  /** このホストで拡張を動かすべきか。 */
  function isActiveOn(settings, hostname) {
    if (!settings.enabled) return false;
    var list = settings.disabledSites || [];
    var m = globalThis.__streamMask && globalThis.__streamMask.matcher;
    for (var i = 0; i < list.length; i++) {
      if (m ? m.matchesDomain(list[i], hostname) : list[i] === hostname) return false;
    }
    return true;
  }

  return {
    KEY: KEY,
    defaults: defaults,
    normalize: normalize,
    newId: newId,
    get: get,
    set: set,
    update: update,
    onChange: onChange,
    isActiveOn: isActiveOn
  };
});
