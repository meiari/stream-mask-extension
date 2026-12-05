/*
 * content script の起動制御。
 *
 * 順番:
 *   1. （確実性重視モードのときだけ）blackout.js が既にページを隠している（同期・無条件）
 *      blackout.js は background が設定に応じて動的に登録する。モードが無効・拡張が無効・
 *      無効化したサイトでは注入されないので、ページは一瞬も隠れない。
 *   2. 設定を読む（ここだけ非同期。実測で数 ms）
 *   3. apply(): matcher を組み、監視を開始し、今ある DOM を走査する
 *   4. ブラックアウトを解除する
 *
 * 設定が変わったときも同じ apply() を通す。前の設定で書き換えたものをいったんすべて元に戻し、
 * 同じタスクの中で今の設定で当て直すので、間に描画は挟まらない。
 * これで「無効にしたら元の文字列が見える」「ルールを消したら即座に見える」が再読み込みなしで成り立つ。
 *
 * 設定読み込み・適用の例外では releaseBlackout を呼ぶ。ウォッチドッグも解除経路になる。
 * 解除は可用性を優先するため、未処理の情報が表示される可能性がある。
 */
(function () {
  'use strict';

  var NS = (globalThis.__streamMask || (globalThis.__streamMask = {}));

  var currentSettings = null;
  var isActive = false;
  var reportTimer = null;

  function releaseBlackout(reason) {
    // blackout.js より先に設定が読めた場合に、後から隠さないよう印を残す
    NS.initialApplied = true;
    if (NS.blackout) NS.blackout.release(reason);
  }

  function reportCount() {
    if (reportTimer) return;
    reportTimer = setTimeout(function () {
      reportTimer = null;
      try {
        chrome.runtime.sendMessage(
          { type: 'stream-mask:count', count: isActive ? NS.masker.getCount() : 0 },
          function () {
            // 受け手がいない場合の lastError は読み捨てる
            void chrome.runtime.lastError;
          }
        );
      } catch (e) {
        /* 拡張の再読み込み直後などは無視してよい */
      }
    }, 300);
  }

  NS.onMasked = reportCount;

  function apply(settings) {
    currentSettings = settings;
    // 前の設定での書き換えを戻す（初回は何もしない）
    NS.masker.restoreAll();

    if (!NS.storage.isActiveOn(settings, location.hostname)) {
      isActive = false;
      NS.observer.stop();
      NS.masker.configure(null, null);
      if (NS.blackout) NS.blackout.restoreTitle();
      releaseBlackout('inactive');
      reportCount();
      return;
    }

    if (NS.blackout) NS.blackout.rearm(settings.blackoutTimeoutMs);

    var matcher = NS.matcher.buildMatcher({
      rules: settings.rules,
      patterns: settings.patterns,
      hostname: location.hostname
    });
    NS.masker.configure(matcher, settings);

    if (matcher.isEmpty && !settings.blurAllInputs) {
      isActive = false;
      NS.observer.stop();
      if (NS.blackout) NS.blackout.restoreTitle();
      releaseBlackout('no-rules');
      reportCount();
      return;
    }

    isActive = true;
    // 監視はスキャンより先。この時点以降に挿入される要素を取りこぼさないため
    NS.observer.start();
    // 伏せ字にしていたタイトルを戻してから走査する。間に描画が挟まらないので、元のタイトルは見えない
    if (NS.blackout) NS.blackout.restoreTitle();
    NS.masker.fullScan(document, false);
    NS.masker.sweepEditables();
    releaseBlackout('scanned');
    reportCount();
  }

  function safeApply(settings) {
    try {
      apply(settings);
    } catch (e) {
      releaseBlackout('error');
      if (console && console.debug) console.debug('[stream-mask]', e);
    }
  }

  try {
    NS.storage
      .get()
      .then(safeApply)
      .catch(function (e) {
        releaseBlackout('error');
        if (console && console.debug) console.debug('[stream-mask]', e);
      });
  } catch (e) {
    releaseBlackout('error');
    if (console && console.debug) console.debug('[stream-mask]', e);
  }

  try {
    NS.storage.onChange(safeApply);
  } catch (e) {
    /* storage が使えない環境では設定追従なしで動かす */
  }

  function status() {
    return {
      count: isActive ? NS.masker.getCount() : 0,
      active: isActive,
      top: window === window.top,
      blackout: NS.blackoutStats || null,
      settings: currentSettings ? { enabled: currentSettings.enabled, blackout: currentSettings.blackout } : null
    };
  }

  // popup は chrome.scripting.executeScript で全フレームのこれを呼んで合計する
  NS.status = status;

  // popup からの問い合わせ（トップのフレームのみ）
  try {
    chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
      if (!msg || msg.type !== 'stream-mask:status') return;
      sendResponse(status());
    });
  } catch (e) {
    /* noop */
  }
})();
