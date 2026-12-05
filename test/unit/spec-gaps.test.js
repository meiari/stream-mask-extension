'use strict';

/*
 * 仕様書（テスト用）3.2 と、日本語サイトで実際によく見る表記との突き合わせ。
 * いずれも最初の検証で見逃し・誤検出していたもの（再発防止のために残している）。
 */

const test = require('node:test');
const assert = require('node:assert');
const m = require('../../src/common/matcher.js');

const DEFAULTS = m.buildMatcher({ rules: [], patterns: {}, hostname: 'example.com' });
const WITH_MYNUMBER = m.buildMatcher({ rules: [], patterns: { myNumber: true }, hostname: 'example.com' });

function myNumber(body11) {
  let sum = 0;
  for (let n = 1; n <= 11; n++) sum += Number(body11[11 - n]) * (n <= 6 ? n + 1 : n - 5);
  const r = sum % 11;
  return body11 + String(r <= 1 ? 0 : 11 - r);
}

// ── 検出できるべきもの ──

const MISSED = [
  ['電話: 全角数字', '０９０-１２３４-５６７８'],
  ['電話: 全角ハイフン（U+FF0D、IME の既定）', '090－1234－5678'],
  ['電話: 括弧つき市外局番', '03(1234)5678'],
  ['電話: 括弧つき市外局番（前置き）', '(03) 1234-5678'],
  ['電話: +81(0) 形式', '+81(0)90-1234-5678'],
  ['〒: 全角ハイフン（U+FF0D）', '〒123－4567'],
  ['〒: 全角数字', '〒１２３-４５６７'],
  ['カード: 全角数字', '４２４２ ４２４２ ４２４２ ４２４２'],
  ['メール: 全角＠', 'taro.yamada＠example.com']
];

for (const [label, text] of MISSED) {
  test(`検出: ${label}`, () => {
    assert.ok(DEFAULTS.test(text), text);
  });
}

test('検出: マイナンバー 4-4-4 区切り', () => {
  const n = myNumber('12345678901');
  assert.ok(WITH_MYNUMBER.test(n.replace(/(\d{4})(\d{4})(\d{4})/, '$1 $2 $3')));
});

// 現状でも通るもの（退行検知用）
test('検出: 〒123-4567 / 4242 4242 4242 4242 / 090-1234-5678 / メール', () => {
  for (const s of ['〒123-4567', '4242 4242 4242 4242', '090-1234-5678', 'taro.yamada@example.com']) {
    assert.ok(DEFAULTS.test(s), s);
  }
});

// ── 誤検出してはいけないもの（仕様 11） ──

test('誤検出しない: 0 始まりの注文番号', () => {
  assert.ok(!DEFAULTS.test('注文番号 0123456789'));
  assert.ok(!DEFAULTS.test('ご注文番号: 01234567891'));
});

test('電話: 区切りなしは携帯・IP の 11 桁か、TEL などの直後だけ拾う', () => {
  assert.ok(DEFAULTS.test('09012345678'));
  assert.ok(DEFAULTS.test('05012345678'));
  assert.ok(DEFAULTS.test('TEL 0312345678'));
  assert.ok(DEFAULTS.test('電話番号：0312345678'));
  assert.ok(DEFAULTS.test('℡0312345678'), '℡ は NFKC で TEL になる');
  assert.ok(!DEFAULTS.test('会員番号 0312345678'));
});

test('電話: 区切りのある形は文脈なしで拾う', () => {
  for (const s of ['03-1234-5678', '0120-123-456', '(03)1234-5678', '090 1234 5678', '+81 90-1234-5678']) {
    assert.ok(DEFAULTS.test(s), s);
  }
});

test('誤検出しない: 日付・版番号・金額・ISBN・追跡番号・〒なし郵便番号', () => {
  for (const s of ['2024-09-24 12:34:56', 'v1.2.3456', '¥1,234,567', 'ISBN978-4-06-293867-0', '4567-8901-2345', '150-0001']) {
    assert.ok(!DEFAULTS.test(s), s);
  }
});
