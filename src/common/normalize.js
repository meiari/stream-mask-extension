/*
 * 表記揺れの吸収。
 *
 * 照合の前に、ページのテキストと登録文字列の両方を同じ規則で「正規形」に寄せる。
 * ページ側は元の文字位置に戻せないとマスクできないので、正規形の各文字が元のどこから
 * 来たかを表す対応表（starts / ends）も一緒に返す。
 *
 * 寄せるもの:
 *  - 全角・半角（NFKC）: ＡＢＣ→ABC、０９０→090、ｶﾀｶﾅ→カタカナ、＠→@、全角スペース→空白、①→1
 *  - 分解された濁点・半濁点（か + ゛ → が。macOS 由来の NFD テキストや半角ｶﾞ）
 *  - ハイフン・ダッシュ・長音の類（‐ ‑ ‒ – — ― − ー ｰ － ﹣）→ '-'
 *  - カタカナ → ひらがな（ヤマダ と やまだ を同一視）
 *  - 人名で揺れやすい旧字体・異体字（髙→高、﨑→崎、邊→辺 など）
 *  - ゼロ幅文字・ソフトハイフン（照合を妨げるだけで表示されない）は捨てる
 *
 * 大文字・小文字はここでは寄せない（ルールごとに区別の有無が違うため、正規表現のフラグで扱う）。
 * スペースの有無は正規表現側で吸収する（matcher.js）。
 */
(function (factory) {
  'use strict';
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  var g = typeof globalThis !== 'undefined' ? globalThis : this;
  (g.__streamMask || (g.__streamMask = {})).normalize = api;
})(function () {
  'use strict';

  /** 人名・地名で使われやすい旧字体・異体字 → 通用字体。 */
  var VARIANTS = {
    '髙': '高', '﨑': '崎', '嵜': '崎', '碕': '崎', '邊': '辺', '邉': '辺', '齋': '斎', '齊': '斉',
    '濱': '浜', '濵': '浜', '澤': '沢', '櫻': '桜', '國': '国', '廣': '広', '瀨': '瀬', '德': '徳',
    '冨': '富', '槗': '橋', '桒': '桑', '眞': '真', '惠': '恵', '實': '実', '榮': '栄', '壽': '寿',
    '龍': '竜', '關': '関', '會': '会', '藏': '蔵', '淺': '浅', '圓': '円', '與': '与', '禮': '礼',
    '萬': '万', '滿': '満', '黑': '黒', '眾': '衆', '讓': '譲', '顯': '顕', '辯': '弁', '邨': '村',
    '峯': '峰', '嶋': '島', '嶌': '島', '舘': '館', '籠': '篭', '檜': '桧', '曾': '曽', '增': '増',
    '靜': '静', '淸': '清', '縣': '県', '發': '発',
    '學': '学', '驛': '駅', '鐵': '鉄', '廳': '庁', '區': '区', '條': '条', '亞': '亜', '惡': '悪',
    '兒': '児', '將': '将', '讀': '読', '變': '変'
  };

  var HYPHENS = {
    0x2010: 1, 0x2011: 1, 0x2012: 1, 0x2013: 1, 0x2014: 1, 0x2015: 1, 0x2212: 1,
    0x30fc: 1, 0xff70: 1, 0xff0d: 1, 0xfe63: 1, 0x2043: 1, 0x2e3a: 1, 0x2e3b: 1
  };

  var DROP = { 0x00ad: 1, 0x200b: 1, 0x200c: 1, 0x200d: 1, 0x2060: 1, 0xfeff: 1 };

  // 分解された濁点・半濁点（結合文字と、半角・全角の単独記号）
  var VOICED = { 0x3099: '゙', 0x309a: '゚', 0xff9e: '゙', 0xff9f: '゚', 0x309b: '゙', 0x309c: '゚' };

  var hasNormalize = typeof ''.normalize === 'function';

  // BMP の1文字ごとの変換結果。NFKC は重いので一度計算したものは覚えておく
  var cache = [];

  function foldChar(ch, cp) {
    if (HYPHENS[cp]) return '-';
    var s = hasNormalize ? ch.normalize('NFKC') : ch;
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      var t = s.charAt(i);
      if (HYPHENS[c]) t = '-';
      else if (c >= 0x30a1 && c <= 0x30f6) t = String.fromCharCode(c - 0x60);
      else if (c === 0x3000 || c === 0x00a0) t = ' ';
      else if (VARIANTS[t]) t = VARIANTS[t];
      out += t;
    }
    return out;
  }

  function isPlainAscii(s) {
    for (var i = 0; i < s.length; i++) if (s.charCodeAt(i) >= 0x80) return false;
    return true;
  }

  /**
   * 正規化して、対応表付きで返す。
   * ASCII だけの文字列は変換が要らないので map: null を返す（呼び出し側は恒等写像として扱う）。
   * @returns {{text: string, starts: number[]|null, ends: number[]|null}}
   */
  function normalizeWithMap(src) {
    if (!src || isPlainAscii(src)) return { text: src || '', starts: null, ends: null };
    var out = [];
    var starts = [];
    var ends = [];
    for (var i = 0; i < src.length; i++) {
      var cp = src.charCodeAt(i);
      if (cp < 0x80) {
        out.push(src.charAt(i));
        starts.push(i);
        ends.push(i + 1);
        continue;
      }
      if (DROP[cp]) continue;

      if (VOICED[cp] && out.length) {
        var prev = out[out.length - 1];
        // ひらがなに寄せた後なので、合成もひらがなで試す
        var composed = hasNormalize ? (prev + VOICED[cp]).normalize('NFC') : '';
        if (composed.length === 1) {
          out[out.length - 1] = composed;
          ends[ends.length - 1] = i + 1;
          continue;
        }
      }

      var ch;
      var width = 1;
      var folded;
      if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < src.length) {
        ch = src.substr(i, 2);
        width = 2;
        folded = foldChar(ch, src.codePointAt(i));
      } else {
        folded = cache[cp];
        if (folded === undefined) {
          folded = foldChar(src.charAt(i), cp);
          cache[cp] = folded;
        }
      }
      for (var k = 0; k < folded.length; k++) {
        out.push(folded.charAt(k));
        starts.push(i);
        ends.push(i + width);
      }
      i += width - 1;
    }
    return { text: out.join(''), starts: starts, ends: ends };
  }

  /**
   * 正規化した文字列だけを返す（対応表を作らないぶん軽い）。
   * ページ上のテキストの大半は何にも一致しないので、まずこちらで照合し、
   * 一致したときだけ normalizeWithMap で位置を戻す。
   */
  function normalizeText(src) {
    if (!src || isPlainAscii(src)) return src || '';
    var out = '';
    for (var i = 0; i < src.length; i++) {
      var cp = src.charCodeAt(i);
      if (cp < 0x80) {
        out += src.charAt(i);
        continue;
      }
      if (DROP[cp]) continue;
      if (VOICED[cp] && out.length) {
        var composed = hasNormalize ? (out.charAt(out.length - 1) + VOICED[cp]).normalize('NFC') : '';
        if (composed.length === 1) {
          out = out.slice(0, -1) + composed;
          continue;
        }
      }
      if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < src.length) {
        out += foldChar(src.substr(i, 2), src.codePointAt(i));
        i++;
        continue;
      }
      var folded = cache[cp];
      if (folded === undefined) {
        folded = foldChar(src.charAt(i), cp);
        cache[cp] = folded;
      }
      out += folded;
    }
    return out;
  }

  return {
    normalizeWithMap: normalizeWithMap,
    normalizeText: normalizeText
  };
});
