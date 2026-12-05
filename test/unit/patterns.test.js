'use strict';

const test = require('node:test');
const assert = require('node:assert');
const patterns = require('../../src/common/patterns.js');

test('Luhn: 有効な番号を通す', () => {
  // 各ブランドのテスト用番号
  ['4242424242424242', '5555555555554444', '378282246310005', '6011111111111117'].forEach((n) => {
    assert.ok(patterns.luhn(n), n);
  });
});

test('Luhn: チェックが合わない番号を弾く', () => {
  ['4242424242424243', '1234567890123456', '0000000000000001'].forEach((n) => {
    assert.ok(!patterns.luhn(n), n);
  });
});

test('マイナンバー: 検査用数字が一致するものだけ通す', () => {
  // 先頭11桁から検査用数字を計算して、正しいものと1つずらしたものを比べる
  const body = '12345678901';
  let sum = 0;
  for (let n = 1; n <= 11; n++) {
    const p = Number(body[11 - n]);
    const q = n <= 6 ? n + 1 : n - 5;
    sum += p * q;
  }
  const r = sum % 11;
  const check = r <= 1 ? 0 : 11 - r;

  assert.ok(patterns.myNumberValid(body + String(check)));
  assert.ok(!patterns.myNumberValid(body + String((check + 1) % 10)));
  assert.ok(!patterns.myNumberValid('1234567890'), '12桁でないものは弾く');
});

test('組み込みパターンの既定値', () => {
  const d = patterns.defaultPatternSettings();
  assert.strictEqual(d.creditCard, true);
  assert.strictEqual(d.email, true);
  assert.strictEqual(d.phoneJP, true);
  assert.strictEqual(d.postalJP, true);
  // 誤検出が多いものは既定で無効
  assert.strictEqual(d.postalLoose, false);
  assert.strictEqual(d.myNumber, false);
});

test('すべてのパターンが正規表現としてコンパイルできる', () => {
  patterns.BUILTIN_PATTERNS.forEach((p) => {
    assert.doesNotThrow(() => new RegExp(p.source, 'g'), p.id);
    assert.ok(typeof p.validate === 'function', p.id + ' に validate がある');
    assert.ok(p.label, p.id + ' に label がある');
  });
});
