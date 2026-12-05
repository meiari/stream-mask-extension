/*
 * ルール（ユーザー登録の文字列 ＋ 組み込みパターン）を1つの matcher にコンパイルする。
 *
 * ここは純粋な文字列処理だけで、DOM にも chrome API にも触らない。
 * 単体テスト（test/unit/matcher.test.js）で検証できるのはこの層。
 */
(function (factory) {
  'use strict';
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  var g = typeof globalThis !== 'undefined' ? globalThis : this;
  (g.__streamMask || (g.__streamMask = {})).matcher = api;
})(function () {
  'use strict';

  var inNode = typeof module !== 'undefined' && module.exports && typeof require === 'function';
  var NSG = typeof globalThis !== 'undefined' ? globalThis.__streamMask : null;
  var patternsApi = inNode ? require('./patterns.js') : NSG && NSG.patterns;
  var normalizeApi = inNode ? require('./normalize.js') : NSG && NSG.normalize;

  var MASK_CHAR = '█';

  function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /** 全角として数える文字か（マスクの見た目の幅を元テキストに近づけるため）。 */
  function isWide(cp) {
    return (
      (cp >= 0x1100 && cp <= 0x115f) ||
      (cp >= 0x2e80 && cp <= 0xa4cf) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe30 && cp <= 0xfe6f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6)
    );
  }

  /**
   * マッチ文字列と同程度の見た目の幅になる █ 列を返す。
   * min は下限の個数。1つのマッチが複数のテキストノードにまたがるときは、断片ごとに 1 まで許す。
   */
  // █ の字幅は一般的なフォントで約 0.71em、半角英数は約 0.5em、全角は 1em（実測）。
  // 半角を幅 1・全角を幅 2 と数えたとき、█ 1 個は幅約 1.4 ぶんになる
  var BLOCK_PER_WIDTH = 0.7;
  var MAX_BLOCKS = 40;

  function maskFor(s, min) {
    var width = 0;
    for (var i = 0; i < s.length; i++) {
      var cp = s.codePointAt(i);
      if (cp > 0xffff) i++;
      width += isWide(cp) ? 2 : 1;
    }
    var n = Math.max(typeof min === 'number' ? min : 2, Math.min(MAX_BLOCKS, Math.round(width * BLOCK_PER_WIDTH)));
    return new Array(n + 1).join(MASK_CHAR);
  }

  /**
   * ドメイン指定がホスト名に一致するか。
   *   '*'               → すべて
   *   'example.com'     → example.com とそのサブドメイン
   *   '*.example.com'   → サブドメインのみ（apex は含まない）
   */
  function matchesDomain(pattern, hostname) {
    if (!pattern) return false;
    var p = String(pattern).trim().toLowerCase().replace(/\.$/, '');
    var h = String(hostname || '').trim().toLowerCase().replace(/\.$/, '');
    if (!p || p === '*') return true;
    if (!h) return false;
    if (p.indexOf('*.') === 0) {
      var base = p.slice(2);
      return h.length > base.length + 1 && h.slice(-(base.length + 1)) === '.' + base;
    }
    if (h === p) return true;
    return h.length > p.length && h.slice(-(p.length + 1)) === '.' + p;
  }

  /** そのルールが今のホストで有効か。domains 未指定・空は「全サイト」扱い。 */
  function ruleAppliesTo(rule, hostname) {
    var domains = rule.domains;
    if (!domains || domains.length === 0) return true;
    for (var i = 0; i < domains.length; i++) {
      if (matchesDomain(domains[i], hostname)) return true;
    }
    return false;
  }

  function isAsciiWordChar(ch) {
    return /^[A-Za-z0-9_]$/.test(ch);
  }

  /**
   * 登録文字列を正規表現にする。
   *  - 文字列は正規化してから使う（ページ側も同じ規則で正規化してから照合するため）
   *  - 文字列中の空白は「0 個以上の空白」にする（山田 太郎 ⇔ 山田太郎 ⇔ 山田　太郎）
   *  - ASCII 以外の文字どうしの間にも空白を許す（均等割付の「山 田 太 郎」など）
   *  - wholeWord のときは両端に語境界を付ける。CJK には \b が効かないので、端が単語文字のときだけ
   */
  function rulePattern(text, wholeWord) {
    var norm = normalizeApi ? normalizeApi.normalizeText(text) : text;
    var chars = Array.from(norm.trim());
    var out = '';
    var prev = null;
    var gap = false;
    for (var i = 0; i < chars.length; i++) {
      var ch = chars[i];
      if (/\s/.test(ch)) {
        gap = true;
        continue;
      }
      if (prev !== null) {
        if (gap || prev.charCodeAt(0) >= 0x80 || ch.charCodeAt(0) >= 0x80) out += '\\s*';
      }
      out += escapeRegExp(ch);
      prev = ch;
      gap = false;
    }
    if (!out) return null;
    if (wholeWord) {
      if (isAsciiWordChar(chars[0])) out = '\\b' + out;
      if (isAsciiWordChar(chars[chars.length - 1])) out = out + '\\b';
    }
    return { source: out, length: chars.length };
  }

  function countDigits(s) {
    var n = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c >= 48 && c <= 57) n++;
    }
    return n;
  }

  function sortByLengthDesc(a, b) {
    return b.length - a.length;
  }

  function sources(list) {
    return list.map(function (p) {
      return p.source;
    });
  }

  /**
   * matcher を組み立てる。
   * @param {{rules?: Array, patterns?: Object, hostname?: string}} opts
   */
  function buildMatcher(opts) {
    opts = opts || {};
    var hostname = opts.hostname || '';
    var rules = opts.rules || [];
    var patternSettings = opts.patterns || {};

    var sensitive = [];
    var insensitive = [];
    for (var i = 0; i < rules.length; i++) {
      var rule = rules[i];
      if (!rule || !rule.text) continue;
      if (rule.enabled === false) continue;
      if (!ruleAppliesTo(rule, hostname)) continue;
      var piece = rulePattern(rule.text, rule.wholeWord);
      if (piece) (rule.caseSensitive ? sensitive : insensitive).push(piece);
    }

    // 長いものを先に並べる。交替は左優先なので、短い方が先にあると部分的にしか隠れない。
    sensitive.sort(sortByLengthDesc);
    insensitive.sort(sortByLengthDesc);

    // overlap: true のソースは、マッチした次の文字から探索し直す。
    // 統合した正規表現の中では exec がマッチ末尾まで lastIndex を進めてしまうため、
    // 「山田太」と「田太郎」のように重なるルールの後ろ側が取りこぼされる。
    var srcs = [];
    if (sensitive.length) {
      srcs.push({ re: new RegExp(sources(sensitive).join('|'), 'g'), validate: null, overlap: true });
    }
    if (insensitive.length) {
      srcs.push({ re: new RegExp(sources(insensitive).join('|'), 'gi'), validate: null, overlap: true });
    }

    var builtin = (patternsApi && patternsApi.BUILTIN_PATTERNS) || [];
    for (var j = 0; j < builtin.length; j++) {
      var p = builtin[j];
      var on = Object.prototype.hasOwnProperty.call(patternSettings, p.id)
        ? !!patternSettings[p.id]
        : !!p.defaultOn;
      if (!on) continue;
      srcs.push({ re: new RegExp(p.source, 'g'), validate: p.validate || null, id: p.id, need: p.need || null, minDigits: p.minDigits || 0 });
    }

    var isEmpty = srcs.length === 0;

    /** 正規化済みテキスト中のマッチ区間を返す（重なりはまだまとめない）。 */
    function findRaw(text) {
      var found = [];
      // パターンの大半は数字か @ か 〒 を含まないと当たらない。テキストの大半はそのどれも含まないので、
      // 先に1回だけ調べて、当たりようのない正規表現を回さない
      var has = { digit: /\d/.test(text), at: text.indexOf('@') !== -1, postal: text.indexOf('〒') !== -1 };
      var digits = -1;
      for (var k = 0; k < srcs.length; k++) {
        var src = srcs[k];
        if (src.need && !has[src.need]) continue;
        if (src.minDigits) {
          if (digits < 0) digits = countDigits(text);
          if (digits < src.minDigits) continue;
        }
        var re = src.re;
        re.lastIndex = 0;
        var m;
        while ((m = re.exec(text)) !== null) {
          if (m[0] === '') {
            re.lastIndex++;
            continue;
          }
          if (!src.validate || src.validate(m[0], text, m.index)) {
            found.push({ start: m.index, end: m.index + m[0].length, id: src.id || 'rule' });
            if (src.overlap) re.lastIndex = m.index + 1;
          } else {
            // 検証に落ちたマッチの内側に、正しいマッチが隠れていることがある。
            // 例: 「#153 4242 4242 4242 4242」は 19 桁として拾われて Luhn に落ちるが、
            // 後ろの 16 桁は本物。末尾まで lastIndex を進めると、これを永久に見逃す。
            re.lastIndex = m.index + 1;
          }
        }
      }
      return found;
    }

    /**
     * テキスト中のマッチ区間を、元のテキストの位置で、重なりなしで返す。
     * 照合は正規化後のテキストで行い、対応表で元の位置に戻す。
     */
    function findMatches(text) {
      if (isEmpty || !text) return [];
      var norm = normalizeApi ? normalizeApi.normalizeText(text) : text;
      var found = findRaw(norm);
      if (found.length && norm !== text) {
        // 一致したときだけ、元の位置への対応表を作って戻す
        var map = normalizeApi.normalizeWithMap(text);
        for (var q = 0; q < found.length; q++) {
          var f = found[q];
          f.start = map.starts[f.start];
          f.end = map.ends[f.end - 1];
        }
      }
      if (found.length <= 1) return found;
      found.sort(function (a, b) {
        return a.start - b.start || b.end - a.end;
      });
      var merged = [found[0]];
      for (var n = 1; n < found.length; n++) {
        var last = merged[merged.length - 1];
        var cur = found[n];
        if (cur.start <= last.end) {
          if (cur.end > last.end) last.end = cur.end;
        } else {
          merged.push(cur);
        }
      }
      return merged;
    }

    function test(text) {
      if (isEmpty || !text) return false;
      return findMatches(text).length > 0;
    }

    /** マスク後の文字列を返す。変化がなければ null（呼び出し側で DOM を触らずに済む）。 */
    function mask(text) {
      var ms = findMatches(text);
      if (ms.length === 0) return null;
      var out = '';
      var pos = 0;
      for (var i2 = 0; i2 < ms.length; i2++) {
        out += text.slice(pos, ms[i2].start) + maskFor(text.slice(ms[i2].start, ms[i2].end));
        pos = ms[i2].end;
      }
      out += text.slice(pos);
      return out === text ? null : out;
    }

    return {
      isEmpty: isEmpty,
      findMatches: findMatches,
      test: test,
      mask: mask
    };
  }

  return {
    buildMatcher: buildMatcher,
    matchesDomain: matchesDomain,
    ruleAppliesTo: ruleAppliesTo,
    escapeRegExp: escapeRegExp,
    maskFor: maskFor,
    MASK_CHAR: MASK_CHAR
  };
});
