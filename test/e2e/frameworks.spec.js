'use strict';

/*
 * 実際のフレームワーク（React 18 / Vue 3 の本物のライブラリ）の上で動かす検証。
 *
 * 合成したフィクスチャでは再現できない、次の点を確かめる:
 *  - サーバー描画された HTML を拡張が塗り替えた後で、フレームワークがハイドレーションする
 *    （Next.js / Nuxt などの実サイトと同じ流れ）。塗り替えがハイドレーションを壊さないか
 *  - フレームワークが同じノードを何度も書き換える（状態更新）と、そのたびに塗り直されるか
 *  - 塗った後もアプリが正しく動くか（イベント・状態・表示の切り替え）
 */

const { test, expect } = require('@playwright/test');
const H = require('./helpers');

test.describe.configure({ mode: 'serial' });

let context;

test.beforeAll(async () => {
  context = await H.launchWithExtension();
  await H.seedSettings(context);
});

test.afterAll(async () => {
  if (context) await H.closeContext(context);
});

async function leaksOf(page) {
  return page.evaluate(() => window.__streamMaskLeaks || []);
}

const VARIANTS = [
  ['React 18 クライアント描画', '/fw/react.html'],
  ['React 18 サーバー描画＋ハイドレーション', '/fw/react.html?ssr=1'],
  ['Vue 3 クライアント描画', '/fw/vue.html'],
  ['Vue 3 サーバー描画＋ハイドレーション', '/fw/vue.html?ssr=1']
];

for (const [label, path] of VARIANTS) {
  test(label, async () => {
    const page = await context.newPage();
    await page.addInitScript(H.leakProbeSource(H.SECRET_LIST));
    await page.goto(H.BASE + path, { waitUntil: 'load' });
    await page.waitForSelector('body[data-ready="1"]');
    await page.waitForTimeout(200);

    const text = (sel) => page.locator(sel).innerText();

    // 初期表示
    expect(await text('#who')).not.toContain(H.SECRETS.name);
    expect(await text('#who')).toContain('█');
    expect(await page.locator('#title-attr').getAttribute('title')).not.toContain(H.SECRETS.name);

    // 塗った後もアプリが動く: 別の名前に切り替わり、戻すとまた塗られる
    await page.click('#toggle');
    await page.waitForTimeout(100);
    expect(await text('#who'), '切り替えが効いていない').toContain('佐藤花子');
    await page.click('#toggle');
    await page.waitForTimeout(100);
    expect(await text('#who')).not.toContain(H.SECRETS.name);
    expect(await text('#who')).not.toContain('佐藤');

    for (let i = 0; i < 3; i++) await page.click('#inc');
    expect(await text('#inc'), 'イベント・状態更新が壊れている').toBe('カウント 3');

    // 同じテキストノードが1トークンずつ伸びるストリーミング
    await page.click('#stream');
    await page.waitForTimeout(500);
    const chat = await text('#chat');
    expect(chat).toContain('連絡先は');
    expect(chat).not.toContain(H.SECRETS.email);

    // 状態経由で値が入る入力欄（制御コンポーネント / v-model）
    await page.click('#fill');
    await page.waitForTimeout(100);
    const input = await page.evaluate(() => {
      const el = document.getElementById('email');
      return { value: el.value, filter: getComputedStyle(el).filter };
    });
    expect(input.value, '入力欄の値を壊してはいけない').toBe(H.SECRETS.email);
    expect(input.filter).not.toBe('none');

    await page.click('#add');
    await page.click('#add');
    await page.waitForTimeout(100);
    const list = await text('#list');
    expect(list).toContain('追加 2');
    expect(list).not.toContain(H.SECRETS.phone);

    await page.waitForTimeout(200);
    const leaks = await leaksOf(page);
    const errors = await page.evaluate(() => window.__errors || []);
    console.log(`\n[${label}] errors=${JSON.stringify(errors)}`);
    await page.close();

    expect(leaks, '1フレームでも見えた:\n' + JSON.stringify(leaks, null, 2)).toEqual([]);
    if (label.startsWith('React 18 サーバー描画')) {
      // 仕様（§2: 元の文字列を破壊的に上書きする）の帰結として、サーバー描画された文字列を塗ると
      // React はハイドレーションの不一致（#418 / #425）を報告し、root 全体をクライアント側で描き直す（#423）。
      // 漏れず、アプリも動くことは上で確かめている。ここでは、それ以外のエラーが出ていないことだけを見る。
      const other = errors.filter((e) => !/Minified React error #(418|423|425)/.test(e));
      expect(other, 'ハイドレーション不一致以外のエラー').toEqual([]);
    } else {
      expect(errors, 'フレームワーク側でエラー・警告が出た').toEqual([]);
    }
  });
}
