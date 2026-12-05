'use strict';

const test = require('node:test');
const assert = require('node:assert');
const m = require('../../src/common/matcher.js');

const ALL_PATTERNS_OFF = {
  creditCard: false,
  email: false,
  phoneJP: false,
  postalJP: false,
  postalLoose: false,
  myNumber: false
};

function literalMatcher(rules, hostname) {
  return m.buildMatcher({ rules, patterns: ALL_PATTERNS_OFF, hostname: hostname || 'example.com' });
}

function patternMatcher(patterns) {
  return m.buildMatcher({ rules: [], patterns: Object.assign({}, ALL_PATTERNS_OFF, patterns), hostname: 'example.com' });
}

test('ルールなし・パターンなしなら何もしない', () => {
  const mm = literalMatcher([]);
  assert.strictEqual(mm.isEmpty, true);
  assert.strictEqual(mm.mask('山田太郎'), null);
});

test('登録した文字列をマスクする', () => {
  const mm = literalMatcher([{ text: '山田太郎' }]);
  const out = mm.mask('担当は山田太郎です');
  assert.ok(out.startsWith('担当は'));
  assert.ok(out.endsWith('です'));
  assert.ok(!out.includes('山田太郎'));
  assert.ok(out.includes('█'));
});

test('変化がないときは null を返す（DOM を触らずに済ませるため）', () => {
  const mm = literalMatcher([{ text: '山田太郎' }]);
  assert.strictEqual(mm.mask('無関係なテキスト'), null);
});

test('既定では大文字小文字を区別しない', () => {
  const mm = literalMatcher([{ text: 'Taro' }]);
  assert.ok(!mm.mask('taro yamada').includes('taro'));
});

test('caseSensitive を立てると区別する', () => {
  const mm = literalMatcher([{ text: 'Taro', caseSensitive: true }]);
  assert.strictEqual(mm.mask('taro yamada'), null);
  assert.ok(mm.test('Taro yamada'));
});

test('wholeWord は英単語の一部にマッチしない', () => {
  const mm = literalMatcher([{ text: 'taro', wholeWord: true }]);
  assert.strictEqual(mm.mask('taroimo'), null);
  assert.ok(mm.test('hello taro !'));
});

test('wholeWord でも CJK は語境界なしで扱う（\\b が効かないため）', () => {
  const mm = literalMatcher([{ text: '山田', wholeWord: true }]);
  assert.ok(mm.test('東京都山田町'));
});

test('正規表現の記号を含む文字列もリテラルとして扱う', () => {
  const mm = literalMatcher([{ text: 'a.b*c' }]);
  assert.ok(mm.test('xxa.b*cxx'));
  assert.strictEqual(mm.mask('axbxc'), null);
});

test('enabled: false のルールは無視する', () => {
  const mm = literalMatcher([{ text: '山田太郎', enabled: false }]);
  assert.strictEqual(mm.isEmpty, true);
});

test('重なるマッチをまとめる（マスクが途中で切れない）', () => {
  const mm = literalMatcher([{ text: '山田太' }, { text: '田太郎' }]);
  const out = mm.mask('山田太郎');
  assert.ok(!out.includes('山'));
  assert.ok(!out.includes('郎'));
  assert.strictEqual(mm.findMatches('山田太郎').length, 1);
});

test('長いルールが短いルールに食われない', () => {
  const mm = literalMatcher([{ text: '山田' }, { text: '山田太郎' }]);
  const ms = mm.findMatches('山田太郎');
  assert.strictEqual(ms.length, 1);
  assert.strictEqual(ms[0].end - ms[0].start, 4);
});

test('ドメイン一致: サブドメインを含む', () => {
  assert.ok(m.matchesDomain('example.com', 'example.com'));
  assert.ok(m.matchesDomain('example.com', 'www.example.com'));
  assert.ok(m.matchesDomain('example.com', 'a.b.example.com'));
  assert.ok(!m.matchesDomain('example.com', 'notexample.com'));
  assert.ok(!m.matchesDomain('example.com', 'example.com.evil.net'));
});

test('ドメイン一致: *.example.com は apex を含まない', () => {
  assert.ok(m.matchesDomain('*.example.com', 'www.example.com'));
  assert.ok(!m.matchesDomain('*.example.com', 'example.com'));
});

test('ドメイン一致: * はすべて', () => {
  assert.ok(m.matchesDomain('*', 'anything.test'));
});

test('ドメイン指定が空のルールは全サイトで有効', () => {
  assert.ok(m.ruleAppliesTo({ text: 'x' }, 'anywhere.test'));
  assert.ok(m.ruleAppliesTo({ text: 'x', domains: [] }, 'anywhere.test'));
});

test('ドメイン指定のあるルールは他サイトで無効', () => {
  const rule = { text: '山田太郎', domains: ['example.com'] };
  assert.ok(m.ruleAppliesTo(rule, 'www.example.com'));
  assert.ok(!m.ruleAppliesTo(rule, 'other.test'));
  assert.strictEqual(literalMatcher([rule], 'other.test').isEmpty, true);
});

test('クレジットカード: Luhn を通るものだけ隠す', () => {
  const mm = patternMatcher({ creditCard: true });
  assert.ok(!mm.mask('番号は 4242 4242 4242 4242 です').includes('4242'));
  assert.strictEqual(mm.mask('注文番号 1234567890123456'), null);
});

test('クレジットカード: 手前に数字があっても中のカード番号を見つける', () => {
  // 「#153 4242 4242 4242 4242」は 19 桁として拾われて Luhn に落ちる。
  // そこで探索を止めると、中にある本物の 16 桁を永久に見逃す。
  const mm = patternMatcher({ creditCard: true });
  const out = mm.mask('#153 4242 4242 4242 4242');
  assert.ok(out !== null, '見つけられていない');
  assert.ok(!out.includes('4242'));
  assert.ok(out.startsWith('#153 '), '手前の行番号まで巻き込んでいる');
});

test('クレジットカード: 区切り文字が混在するものは別物として扱う', () => {
  // 行番号＋電話番号が、たまたま Luhn を通ってしまう組み合わせ
  const mm = patternMatcher({ creditCard: true });
  assert.strictEqual(mm.mask('#174 090-1234-5678'), null);
  // 区切りが揃っていれば拾う
  assert.ok(!mm.mask('4242-4242-4242-4242').includes('4242'));
  assert.ok(!mm.mask('3782 822463 10005').includes('3782'), 'amex の 4-6-5 区切り');
});

test('電話番号は行番号を巻き込まない', () => {
  const mm = patternMatcher({ creditCard: true, phoneJP: true });
  const out = mm.mask('#174 090-1234-5678');
  assert.ok(out.startsWith('#174 '));
  assert.ok(!out.includes('5678'));
});

test('メールアドレスを隠す', () => {
  const mm = patternMatcher({ email: true });
  assert.ok(!mm.mask('連絡先 taro.yamada+tag@example.co.jp まで').includes('@'));
});

test('電話番号: 日本の桁数だけ隠す', () => {
  const mm = patternMatcher({ phoneJP: true });
  assert.ok(!mm.mask('090-1234-5678').includes('5678'));
  assert.ok(!mm.mask('03-1234-5678').includes('5678'));
  assert.ok(!mm.mask('+81-90-1234-5678').includes('5678'));
  // 桁が足りないものは残す
  assert.strictEqual(mm.mask('0-12-34'), null);
});

test('郵便番号: 既定は 〒 付きのみ', () => {
  const strict = patternMatcher({ postalJP: true });
  assert.ok(!strict.mask('〒150-0001').includes('150'));
  assert.strictEqual(strict.mask('型番 150-0001 の在庫'), null, '〒なしは誤検出を避けて残す');

  const loose = patternMatcher({ postalJP: true, postalLoose: true });
  assert.ok(!loose.mask('型番 150-0001 の在庫').includes('150'));
});

test('マイナンバーは既定で無効', () => {
  assert.strictEqual(patternMatcher({}).isEmpty, true);
});

test('マスクの幅が元の見た目に近い', () => {
  // █ ≈ 0.71em、全角 = 1em、半角英数 ≈ 0.5em（一般的なサンセリフでの実測）
  // 全角4文字（4em）→ █ 6個（≈4.3em）
  assert.strictEqual(m.maskFor('山田太郎').length, 6);
  // 半角8文字（≈4em）→ █ 6個
  assert.strictEqual(m.maskFor('12345678').length, 6);
  // 半角23文字のメールアドレス（≈11.5em）→ █ 16個（≈11.4em）
  assert.strictEqual(m.maskFor('taro.yamada@example.com').length, 16);
  // 極端に長くても上限で止める
  assert.ok(m.maskFor('x'.repeat(500)).length <= 40);
  // 極端に短くても下限を保つ
  assert.ok(m.maskFor('a').length >= 2);
});

test('マスク済みのテキストを再度かけても変化しない（無限ループしない）', () => {
  const mm = m.buildMatcher({
    rules: [{ text: '山田太郎' }],
    patterns: { creditCard: true, email: true, phoneJP: true, postalJP: true },
    hostname: 'example.com'
  });
  const once = mm.mask('山田太郎 taro@example.com 090-1234-5678');
  assert.strictEqual(mm.mask(once), null);
});
