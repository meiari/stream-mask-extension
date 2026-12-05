'use strict';

const test = require('node:test');
const assert = require('node:assert');
const n = require('../../src/common/normalize.js');
const m = require('../../src/common/matcher.js');

const OFF = { creditCard: false, email: false, phoneJP: false, postalJP: false, postalLoose: false, myNumber: false };

function rules(list) {
  return m.buildMatcher({ rules: list, patterns: OFF, hostname: 'example.com' });
}

test('正規化: 全角半角・カナ・ハイフン・異体字', () => {
  assert.strictEqual(n.normalizeText('ＡＢＣ０１２'), 'ABC012');
  assert.strictEqual(n.normalizeText('ﾔﾏﾀﾞ'), 'やまだ');
  assert.strictEqual(n.normalizeText('ヤマダ'), 'やまだ');
  assert.strictEqual(n.normalizeText('090－1234‐5678'), '090-1234-5678');
  assert.strictEqual(n.normalizeText('髙橋'), '高橋');
  assert.strictEqual(n.normalizeText('山﨑'), '山崎');
  assert.strictEqual(n.normalizeText('渡邊'), '渡辺');
  assert.strictEqual(n.normalizeText('a​b'), 'ab', 'ゼロ幅スペースは捨てる');
  assert.strictEqual(n.normalizeText('が'), 'が', '分解された濁点を合成する');
});

test('正規化: 対応表は元の文字位置を指す', () => {
  const r = n.normalizeWithMap('xｶﾞy');
  assert.strictEqual(r.text, 'xがy');
  // 「が」は元の ｶﾞ（2文字）に対応する
  assert.strictEqual(r.starts[1], 1);
  assert.strictEqual(r.ends[1], 3);
  const r2 = n.normalizeWithMap('a​b');
  assert.deepStrictEqual([r2.starts, r2.ends], [[0, 2], [1, 3]]);
});

test('正規化: ASCII だけなら対応表を作らない', () => {
  assert.strictEqual(n.normalizeWithMap('plain text').starts, null);
});

test('正規化: 2つの関数の結果が一致する', () => {
  for (const s of ['ﾔﾏﾀﾞ ﾀﾛｳ', '０９０－１２３４', '㈱山田', 'abc', 'ｶﾞｷﾞ', '😀山田', 'a­b']) {
    assert.strictEqual(n.normalizeText(s), n.normalizeWithMap(s).text, s);
  }
});

test('登録文字列: 空白の有無・全角空白・均等割付を同一視する', () => {
  const mm = rules([{ text: '山田太郎' }]);
  for (const s of ['山田 太郎', '山田　太郎', '山 田 太 郎', '山田 太郎', '山田​太郎']) {
    assert.ok(mm.test(s), s);
  }
  const spaced = rules([{ text: '山田 太郎' }]);
  assert.ok(spaced.test('山田太郎'));
});

test('登録文字列: カタカナ・ひらがな・半角カナを同一視する', () => {
  const mm = rules([{ text: 'ヤマダ タロウ' }]);
  for (const s of ['やまだたろう', 'ﾔﾏﾀﾞ ﾀﾛｳ', 'ヤマダタロウ']) assert.ok(mm.test(s), s);
});

test('登録文字列: 旧字体・異体字を同一視する（どちらで登録しても）', () => {
  assert.ok(rules([{ text: '高橋' }]).test('髙橋さん'));
  assert.ok(rules([{ text: '髙橋' }]).test('高橋さん'));
  assert.ok(rules([{ text: '山崎' }]).test('山﨑'));
});

test('登録文字列: 全角英数と大文字小文字', () => {
  assert.ok(rules([{ text: 'yamada' }]).test('ＹＡＭＡＤＡ'));
  assert.ok(!rules([{ text: 'yamada', caseSensitive: true }]).test('ＹＡＭＡＤＡ'));
  assert.ok(rules([{ text: 'Yamada', caseSensitive: true }]).test('Ｙａｍａｄａ'));
});

test('マスク範囲は元のテキスト上の位置で返る', () => {
  const mm = rules([{ text: 'やまだ' }]);
  const text = '担当ﾔﾏﾀﾞです';
  const ms = mm.findMatches(text);
  assert.strictEqual(ms.length, 1);
  assert.strictEqual(text.slice(ms[0].start, ms[0].end), 'ﾔﾏﾀﾞ');
  const out = mm.mask(text);
  assert.ok(out.startsWith('担当') && out.endsWith('です'), out);
});

test('全角のパターンも元の位置でマスクする', () => {
  const mm = m.buildMatcher({ rules: [], patterns: {}, hostname: 'example.com' });
  const out = mm.mask('連絡先: ０９０－１２３４－５６７８ まで');
  assert.ok(out.startsWith('連絡先: '));
  assert.ok(out.endsWith(' まで'));
  assert.ok(!/[０-９]/.test(out));
});
