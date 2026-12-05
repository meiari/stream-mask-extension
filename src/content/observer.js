/*
 * 動的コンテンツの監視。
 *
 * MutationObserver の microtask コールバックで、対応する DOM 変更を早期に処理する。
 * 未対応の描画方式やサイトとの競合もあるため、任意の表示・キャプチャ経路で
 * 一瞬の露出も起きないという保証にはならない。制限は docs/DISCLAIMER.en.md を参照。
 */
(function () {
  'use strict';

  var NS = (globalThis.__streamMask || (globalThis.__streamMask = {}));

  var OBSERVE_OPTS = {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    // 自分が付ける data-stream-mask-blur / style で無限ループしないよう、見る属性を絞る
    attributeFilter: [
      'title',
      'alt',
      'placeholder',
      'aria-label',
      'aria-placeholder',
      'data-original-title',
      'href',
      'contenteditable',
      // shadow-hook.js（MAIN world）が shadow root を付けた瞬間に立てる印
      'data-stream-mask-shadow'
    ]
  };

  var observers = [];
  var started = false;
  var lastHref = '';

  function handle(records) {
    var masker = NS.masker;
    if (!masker || !started) return;
    var n = 0;
    try {
      n = masker.processMutations(records);
    } catch (e) {
      report(e);
    }
    // 消えたノードの分だけ件数も減るので、マスクしなかった変化でも件数を送り直す（送信は間引かれる）
    if (typeof NS.onMasked === 'function') NS.onMasked();
    void n;
    // ページが html を作り直した場合にブラックアウトを貼り直す
    if (NS.blackout && NS.blackout.isEngaged() && !NS.blackout.isReleased()) {
      NS.blackout.reinforce();
    }
    // SPA 遷移の検出。history.pushState は isolated world からはフックできないので、
    // URL の変化を見て全体を再スキャンする。
    if (location.href !== lastHref) {
      lastHref = location.href;
      scheduleFullScan();
    }
  }

  function report(e) {
    if (typeof console !== 'undefined' && console.debug) {
      console.debug('[stream-mask]', e);
    }
  }

  function observeRoot(root) {
    if (!started) return null;
    try {
      var mo = new MutationObserver(handle);
      mo.observe(root, OBSERVE_OPTS);
      observers.push(mo);
      return mo;
    } catch (e) {
      report(e);
      return null;
    }
  }

  /*
   * 入力欄だけは毎フレーム見に行く。
   *
   * element.value への代入は MutationObserver に記録を残さず、イベントも発火しない。
   * rAF のコールバックで、対応する入力欄を描画前に確認するよう試みる。
   * これは検出の補助であり、任意のページでの漏れ防止を保証するものではない。
   *
   * 見るのは走査中に見つけて登録した入力欄だけ（shadow root の中のものも含む）。
   * querySelectorAll を毎フレーム回さないので、入力欄の数に比例した軽いコストで済む。
   */
  function sweepLoop() {
    if (!started) return;
    requestAnimationFrame(sweepLoop);
    if (document.hidden) return;
    try {
      if (NS.masker.sweepEditables() > 0 && typeof NS.onMasked === 'function') NS.onMasked();
    } catch (e) {
      report(e);
    }
  }

  function scheduleFullScan() {
    requestAnimationFrame(function () {
      if (!started) return;
      try {
        if (NS.masker.fullScan(document, true) > 0 && typeof NS.onMasked === 'function') NS.onMasked();
        NS.masker.sweepEditables();
      } catch (e) {
        report(e);
      }
    });
  }

  function start() {
    if (started) return;
    started = true;
    lastHref = location.href;

    // 新しく見つかった open shadow root にも観測を張る。
    // 走査は見つけた側（masker）が続けてやるので、ここでは観測だけ。
    NS.onShadowRoot = observeRoot;

    // documentElement ではなく document を見る。document.open() / write() や
    // html 要素の差し替えで documentElement が作り直されても監視が外れないように。
    observeRoot(document);
    sweepLoop();
  }

  function stop() {
    for (var i = 0; i < observers.length; i++) observers[i].disconnect();
    observers = [];
    started = false;
    // 次に start したとき、既知の shadow root にも観測を張り直せるように忘れる
    if (NS.masker) NS.masker.resetShadowRoots();
  }

  addEventListener('popstate', function () {
    if (started) scheduleFullScan();
  }, true);
  addEventListener('hashchange', function () {
    if (started) scheduleFullScan();
  }, true);
  // パース完了・読み込み完了のタイミングで念のためもう一度さらう
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      if (started) scheduleFullScan();
    }, { once: true });
  }
  addEventListener('load', function () {
    if (started) scheduleFullScan();
  }, { once: true });

  NS.observer = {
    start: start,
    stop: stop,
    scheduleFullScan: scheduleFullScan,
    isStarted: function () {
      return started;
    }
  };
})();
