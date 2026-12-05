/*
 * 確実性重視モード：document_start の時点で無条件にページを隠す。
 *
 * このファイルは manifest には載っていない。background.js が「拡張が有効・モードが有効」のときだけ
 * chrome.scripting.registerContentScripts で登録し、無効化したサイトは excludeMatches で外す。
 * そのためモードを切ったとき・無効なサイトでは注入自体されず、ページは一瞬も隠れない。
 *
 * なぜ「設定を読んでから隠す」ではないのか:
 *   chrome.storage の読み出しは非同期なので、設定を待つ間にページは描画されてしまう。
 *   隠すべきかどうかを知る前に隠しておき、要らなければすぐ外す方が漏れない。
 *
 * 絶対に避けたいのは「拡張のバグでページが永久に真っ白」なので、解除の経路を三重にしてある:
 *   1. 通常の解除（初回スキャン完了後）
 *   2. ウォッチドッグ（既定 3 秒）
 *   3. pagehide / 例外時の強制解除
 */
(function () {
  'use strict';

  var NS = (globalThis.__streamMask || (globalThis.__streamMask = {}));

  var STYLE_ID = '__stream_mask_blackout__';
  var CSS = 'html{visibility:hidden!important;opacity:0!important}';

  // タブ名はブラウザ UI に出るので、本文を隠してもそこだけ見えてしまう。
  // <title> がパースされてから初回スキャンが終わるまでの数 ms を伏せ字で埋める。
  var PLACEHOLDER = '…';

  var engaged = false;
  var released = false;
  var styleEl = null;
  var watchdog = null;
  var startedAt = 0;
  var titleObserver = null;
  var savedTitle = null;

  function root() {
    return document.documentElement;
  }

  function applyInline() {
    var el = root();
    if (!el || !el.style) return;
    // インラインの !important は、ページ側の author スタイルより強い。
    el.style.setProperty('visibility', 'hidden', 'important');
    el.style.setProperty('opacity', '0', 'important');
  }

  function clearInline() {
    var el = root();
    if (!el || !el.style) return;
    el.style.removeProperty('visibility');
    el.style.removeProperty('opacity');
  }

  function insertStyle() {
    var el = root();
    if (!el) return;
    if (styleEl && styleEl.isConnected) return;
    styleEl = document.createElement('style');
    styleEl.id = STYLE_ID;
    styleEl.textContent = CSS;
    el.appendChild(styleEl);
  }

  /**
   * <title> が入ってきた瞬間に伏せ字へ差し替える。元のテキストは覚えておき、
   * 解除時に戻してから masker にかける（戻す→マスクするの間に描画は挟まらない）。
   */
  function guardTitle() {
    var swap = function () {
      var t = document.title;
      if (t && t !== PLACEHOLDER) {
        savedTitle = t;
        document.title = PLACEHOLDER;
      }
    };
    swap();
    try {
      titleObserver = new MutationObserver(swap);
      titleObserver.observe(document, { childList: true, subtree: true, characterData: true });
    } catch (e) {
      /* 監視できない環境ではタイトルの保護だけ諦める */
    }
  }

  /** 伏せ字を解いて元のタイトルに戻す。戻した値を返す（masker がここを起点に走る）。 */
  function restoreTitle() {
    if (titleObserver) {
      titleObserver.disconnect();
      titleObserver = null;
    }
    if (savedTitle === null) return null;
    var t = savedTitle;
    savedTitle = null;
    if (document.title === PLACEHOLDER) document.title = t;
    return t;
  }

  function engage(timeoutMs) {
    if (engaged || released) return;
    // 静的に登録された main.js と、動的に登録されたこのファイルの注入順は保証されない。
    // 先に設定を読み終えて走査まで済んでいるなら、隠す理由はない
    if (NS.initialApplied) {
      released = true;
      return;
    }
    engaged = true;
    startedAt = (performance && performance.now) ? performance.now() : Date.now();
    applyInline();
    insertStyle();
    guardTitle();
    watchdog = setTimeout(function () {
      release('watchdog');
    }, typeof timeoutMs === 'number' ? timeoutMs : 3000);
    // ページ離脱時に隠れたままにならないよう保険をかける
    addEventListener('pagehide', function () {
      release('pagehide');
    }, { once: true, capture: true });
  }

  function release(reason) {
    if (released) return 0;
    released = true;
    if (watchdog) {
      clearTimeout(watchdog);
      watchdog = null;
    }
    // masker が先に取り出していれば no-op。ウォッチドッグや例外で来た場合はここで素に戻す
    // （マスクできない状況でタイトルを伏せ字のまま放置しない＝壊れた状態を残さない側に倒す）。
    restoreTitle();
    clearInline();
    if (styleEl) {
      if (styleEl.parentNode) styleEl.parentNode.removeChild(styleEl);
      styleEl = null;
    }
    var now = (performance && performance.now) ? performance.now() : Date.now();
    var elapsed = engaged ? now - startedAt : 0;
    // E2E の遅延計測はここを読む
    NS.blackoutStats = { reason: reason || 'normal', elapsedMs: elapsed, engaged: engaged };
    try {
      document.documentElement.setAttribute('data-stream-mask-ready', String(Math.round(elapsed)));
    } catch (e) {
      /* 属性が付けられなくても動作には影響しない */
    }
    return elapsed;
  }

  /** 設定を読んだ後にウォッチドッグの時間を張り直す。 */
  function rearm(timeoutMs) {
    if (released || !engaged) return;
    if (typeof timeoutMs !== 'number' || !(timeoutMs > 0)) return;
    if (watchdog) clearTimeout(watchdog);
    var remaining = timeoutMs - (((performance && performance.now) ? performance.now() : Date.now()) - startedAt);
    watchdog = setTimeout(function () {
      release('watchdog');
    }, Math.max(0, remaining));
  }

  /** ページ側が html を書き換えて style を飛ばした場合に貼り直す。 */
  function reinforce() {
    if (released || !engaged) return;
    applyInline();
    insertStyle();
  }

  NS.blackout = {
    engage: engage,
    release: release,
    rearm: rearm,
    restoreTitle: restoreTitle,
    reinforce: reinforce,
    isReleased: function () {
      return released;
    },
    isEngaged: function () {
      return engaged;
    }
  };

  // 設定を待たずに即座に隠す。ここが1行でも遅れると漏れる。
  engage(3000);
})();
