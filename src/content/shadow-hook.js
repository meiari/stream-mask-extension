/*
 * ページ側（MAIN world）に入れる唯一のコード。
 *
 * attachShadow は MutationObserver に何の記録も残さない。ホスト要素が既に DOM にある状態で
 * 後から shadow root を付けられると、isolated world 側からは発見する手段がなく、
 * 中身がそのまま表示され続ける。
 *
 * content script の isolated world からページの Element.prototype は差し替えられないので、
 * ここだけ MAIN world で動かし、shadow root が付いた瞬間にホストへ印を付ける。
 * 属性の変化は DOM 越しに isolated world の MutationObserver へ届く。
 *
 * ページに触る副作用を最小にするため、やることは属性を1つ付けるだけにしてある。
 */
(function () {
  'use strict';

  var MARK = 'data-stream-mask-shadow';
  var proto = Element.prototype;
  var original = proto.attachShadow;

  if (typeof original !== 'function' || original.__streamMaskPatched) return;

  function attachShadow(init) {
    var root = original.apply(this, arguments);
    try {
      // 同じ値を入れ直しても記録は出るので、初回だけにする
      if (!this.hasAttribute(MARK)) this.setAttribute(MARK, '');
    } catch (e) {
      /* 印が付けられなくても shadow root 自体は返す */
    }
    return root;
  }

  attachShadow.__streamMaskPatched = true;

  try {
    // toString() でページ側の判定が壊れないよう、見た目は元の関数に寄せておく
    Object.defineProperty(attachShadow, 'name', { value: 'attachShadow', configurable: true });
    Object.defineProperty(attachShadow, 'length', { value: original.length, configurable: true });
    proto.attachShadow = attachShadow;
  } catch (e) {
    /* 差し替えられない環境では、遅延 shadow root の検出だけ諦める */
  }
})();
