/*
 * 組み込みの検出パターン。
 *
 * 各パターンは「広めに拾う正規表現」＋「validate() で絞り込む」の二段構えにしている。
 * 正規表現だけで精度を出そうとすると読めなくなる上に、誤検出（配信中に関係ない数字が
 * 黒塗りされる）と見逃しのどちらも増えるため。
 *
 * このファイルはブラウザ拡張と node:test の両方から読み込まれる。
 */
(function (factory) {
  'use strict';
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  var g = typeof globalThis !== 'undefined' ? globalThis : this;
  (g.__streamMask || (g.__streamMask = {})).patterns = api;
})(function () {
  'use strict';

  /** Luhn チェック。クレジットカード番号の誤検出を落とすのに使う。 */
  function luhn(digits) {
    var sum = 0;
    var alt = false;
    for (var i = digits.length - 1; i >= 0; i--) {
      var n = digits.charCodeAt(i) - 48;
      if (n < 0 || n > 9) return false;
      if (alt) {
        n *= 2;
        if (n > 9) n -= 9;
      }
      sum += n;
      alt = !alt;
    }
    return digits.length > 0 && sum % 10 === 0;
  }

  /**
   * マイナンバー（個人番号）の検査用数字。
   * 先頭11桁を右から n=1..11 と数え、Q(n) = n+1 (1<=n<=6) / n-5 (7<=n<=11) を掛けて合計、
   * r = 合計 % 11 として、r <= 1 なら 0、それ以外は 11 - r が12桁目になる。
   */
  function myNumberValid(digits) {
    if (digits.length !== 12) return false;
    var body = digits.slice(0, 11);
    var sum = 0;
    for (var n = 1; n <= 11; n++) {
      var p = body.charCodeAt(11 - n) - 48;
      if (p < 0 || p > 9) return false;
      var q = n <= 6 ? n + 1 : n - 5;
      sum += p * q;
    }
    var r = sum % 11;
    var check = r <= 1 ? 0 : 11 - r;
    return check === digits.charCodeAt(11) - 48;
  }

  function digitsOf(s) {
    return s.replace(/\D/g, '');
  }

  // 区切りなしの 10 桁固定電話は注文番号などと区別できないので、手前にこの手の語があるときだけ拾う
  var PHONE_CONTEXT = /(?:tel|phone|fax|電話|携帯|連絡先|☎)[^0-9]{0,6}$/i;

  /**
   * パターン定義。
   *
   * 正規表現は normalize.js で正規化した後のテキストに当てる。つまり全角数字・全角記号・
   * 各種ハイフン・長音はすべて ASCII に寄せ済みで、ここでは半角だけを考えればよい。
   *
   *  id        : 設定キー
   *  label     : 設定画面の表示名
   *  note      : 設定画面の補足（誤検出の傾向など）
   *  defaultOn : 既定で有効か
   *  need      : 正規化済みテキストがこれを含まないなら照合を省く（'digit' / 'at' / 'postal'）
   *  minDigits : テキスト中の数字がこれより少なければ照合を省く
   *  source    : 正規表現ソース（毎回 new RegExp するので lastIndex の汚染がない）
   *  validate  : (マッチ文字列, 正規化済みテキスト全体, マッチ位置) → true なら採用
   */
  var BUILTIN_PATTERNS = [
    {
      id: 'creditCard',
      need: 'digit',
      minDigits: 13,
      label: 'クレジットカード番号',
      note: 'Luhn チェックを通ったものだけマスクします',
      defaultOn: true,
      source: '\\b(?:\\d[ -]?){12,18}\\d\\b',
      validate: function (m) {
        var d = digitsOf(m);
        if (d.length < 13 || d.length > 19) return false;
        // 実際のカード番号は区切りの種類が揃っている（4242 4242 … か 4242-4242-… か区切りなし）。
        // 混在しているものは、たまたま Luhn を通った別々の数字の並び（行番号＋電話番号など）。
        var seps = m.replace(/\d/g, '');
        if (seps.length > 0 && !/^ +$/.test(seps) && !/^-+$/.test(seps)) return false;
        return luhn(d);
      }
    },
    {
      id: 'email',
      need: 'at',
      label: 'メールアドレス',
      note: '',
      defaultOn: true,
      source: '[A-Za-z0-9._%+\\-]+@[A-Za-z0-9\\-]+(?:\\.[A-Za-z0-9\\-]+)*\\.[A-Za-z]{2,}',
      validate: function (m) {
        return m.length <= 254;
      }
    },
    {
      id: 'phoneJP',
      need: 'digit',
      minDigits: 10,
      label: '電話番号（日本）',
      note: '0 始まり 10〜11 桁（区切りあり・括弧・+81 形式）。区切りなしは携帯・IP電話か「TEL」等の直後のみ',
      defaultOn: true,
      source:
        '(?:\\+81[-\\s.]?(?:\\(0\\)[-\\s.]?)?\\d{1,4}|\\(0\\d{1,4}\\)|(?<![\\d.\\-])0\\d{1,4})' +
        '(?:[-\\s.()]{0,2}\\d{1,4}){1,2}(?:[-\\s.()]{0,2}\\d{3,4})(?![\\d])',
      validate: function (m, text, index) {
        var d = digitsOf(m);
        var intl = m.charAt(0) === '+';
        if (intl) {
          d = d.slice(2);
          if (d.charAt(0) !== '0') d = '0' + d;
        }
        if (d.charAt(0) !== '0') return false;
        if (d.length === 11) {
          // 11 桁は携帯・PHS・IP・M2M（0X0）と 0800
          if (!/^0[1-9]0/.test(d)) return false;
        } else if (d.length !== 10) {
          return false;
        }
        if (intl || /[-\s.()]/.test(m)) return true;
        // 区切りなし: 携帯・IP 電話の 11 桁はそれだけで拾う。それ以外は文脈が要る
        if (d.length === 11 && /^0[5-9]0/.test(d)) return true;
        var before = typeof text === 'string' ? text.slice(Math.max(0, index - 16), index) : '';
        return PHONE_CONTEXT.test(before);
      }
    },
    {
      id: 'postalJP',
      need: 'postal',
      minDigits: 7,
      label: '郵便番号（〒付き）',
      note: '〒123-4567 の形式のみ',
      defaultOn: true,
      source: '〒\\s?\\d{3}\\s?-?\\s?\\d{4}(?!\\d)',
      validate: function () {
        return true;
      }
    },
    {
      id: 'postalLoose',
      need: 'digit',
      minDigits: 7,
      label: '郵便番号（〒なしも含む）',
      note: '123-4567 形式。商品番号・型番なども拾うため誤検出が多い',
      defaultOn: false,
      source: '(?<![\\d\\-])\\d{3}-\\d{4}(?![\\d\\-])',
      validate: function () {
        return true;
      }
    },
    {
      id: 'myNumber',
      need: 'digit',
      minDigits: 12,
      label: 'マイナンバー（個人番号）',
      note: '12桁（4桁ごとの区切りも可）かつ検査用数字が一致するもののみ',
      defaultOn: false,
      source: '(?<![\\d\\-])\\d{4}([ -]?)\\d{4}\\1\\d{4}(?![\\d\\-])',
      validate: function (m) {
        return myNumberValid(digitsOf(m));
      }
    }
  ];

  var BY_ID = {};
  for (var i = 0; i < BUILTIN_PATTERNS.length; i++) BY_ID[BUILTIN_PATTERNS[i].id] = BUILTIN_PATTERNS[i];

  function defaultPatternSettings() {
    var out = {};
    for (var i = 0; i < BUILTIN_PATTERNS.length; i++) {
      out[BUILTIN_PATTERNS[i].id] = BUILTIN_PATTERNS[i].defaultOn;
    }
    return out;
  }

  return {
    BUILTIN_PATTERNS: BUILTIN_PATTERNS,
    byId: function (id) {
      return BY_ID[id] || null;
    },
    defaultPatternSettings: defaultPatternSettings,
    luhn: luhn,
    myNumberValid: myNumberValid
  };
});
