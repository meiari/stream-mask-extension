'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const H = require('./helpers');

test.describe.configure({ mode: 'serial' });

const SHOTS = path.resolve(__dirname, '../../test-results/screens');

let context;

test.beforeAll(async () => {
  context = await H.launchWithExtension();
  await H.seedSettings(context);
  fs.mkdirSync(SHOTS, { recursive: true });
});

test.afterAll(async () => {
  if (context) await H.closeContext(context);
});

/** 毎フレーム走査プローブを仕込んでから開く。 */
async function openPage(url) {
  const page = await context.newPage();
  await page.addInitScript(H.leakProbeSource(H.SECRET_LIST));
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  return page;
}

/** すべてのフレームから露出ログを集める。 */
async function collectLeaks(page) {
  const all = [];
  for (const frame of page.frames()) {
    try {
      const r = await frame.evaluate(() => ({
        leaks: window.__streamMaskLeaks || [],
        frames: window.__streamMaskFrames || 0
      }));
      for (const l of r.leaks) all.push({ ...l, frame: frame.url() });
    } catch (e) {
      /* 遷移で消えたフレームは無視 */
    }
  }
  return all;
}

async function expectNoLeaks(page) {
  // プローブが十分な回数回ったことを保証してから読む
  await page.waitForTimeout(250);
  const found = await collectLeaks(page);
  expect(
    found,
    '1フレームでも見えた秘匿文字列:\n' + JSON.stringify(found, null, 2)
  ).toEqual([]);
  // プローブが本当に回っていたかも確かめる（0フレームなら検査していないのと同じ）
  const frames = await page.evaluate(() => window.__streamMaskFrames || 0);
  expect(frames, 'プローブが1フレームも回っていない').toBeGreaterThan(3);
}

/** 目視確認用に連続でスクリーンショットを撮る。 */
async function burst(page, name, count = 6, intervalMs = 120) {
  for (let i = 0; i < count; i++) {
    await page.screenshot({ path: path.join(SHOTS, `${name}-${String(i).padStart(2, '0')}.png`) });
    await page.waitForTimeout(intervalMs);
  }
}

async function bodyText(page) {
  return page.evaluate(() => document.body.innerText);
}

test('静的ページ: 初期HTMLの秘匿情報を隠し、無関係な数字は残す', async () => {
  const page = await openPage(H.BASE + '/static.html');
  await page.waitForLoadState('load');

  const text = await bodyText(page);
  for (const s of H.SECRET_LIST) expect(text).not.toContain(s);
  expect(text).toContain('█');

  // 誤検出していないこと（Luhn を通らない番号・〒なしの郵便番号は触らない）
  expect(text).toContain('1234567890123456');
  expect(text).toContain('150-0001');

  // タブ名もマスクされている
  expect(await page.title()).not.toContain(H.SECRETS.name);

  await expectNoLeaks(page);
  await page.screenshot({ path: path.join(SHOTS, 'static.png') });
  await page.close();
});

test('遅延挿入: 50ms〜1000ms で入る要素も1フレームも見せない', async () => {
  const page = await openPage(H.BASE + '/delayed.html');
  await burst(page, 'delayed', 12, 120);

  const text = await bodyText(page);
  for (const s of H.SECRET_LIST) expect(text).not.toContain(s);
  // 各経路（innerHTML / appendChild / nodeValue 書き換え）が実際に走ったこと
  expect(text).toContain('50ms');
  expect(text).toContain('600ms');
  expect(text).toContain('1000ms');
  expect(await page.title()).not.toContain(H.SECRETS.name);

  await expectNoLeaks(page);
  await page.close();
});

test('fetch して innerHTML に流し込むページ', async () => {
  const page = await openPage(H.BASE + '/fetched.html');
  await page.waitForSelector('body[data-loaded="1"]');
  await page.waitForTimeout(200);

  const text = await bodyText(page);
  for (const s of H.SECRET_LIST) expect(text).not.toContain(s);
  expect(text).toContain('█');

  await expectNoLeaks(page);
  await page.close();
});

test('無限スクロール: スクロールで足される行', async () => {
  const page = await openPage(H.BASE + '/scroll.html');
  await page.waitForLoadState('load');

  for (let i = 0; i < 8; i++) {
    await page.mouse.wheel(0, 2000);
    await page.waitForTimeout(80);
    if (i % 3 === 0) {
      await page.screenshot({ path: path.join(SHOTS, `scroll-${i}.png`) });
    }
  }
  await page.waitForTimeout(200);

  const text = await bodyText(page);
  for (const s of H.SECRET_LIST) expect(text).not.toContain(s);
  const rows = await page.evaluate(() => document.querySelectorAll('.row').length);
  expect(rows, 'スクロールで行が増えていない').toBeGreaterThan(30);

  await expectNoLeaks(page);
  await page.close();
});

test('SVG内テキスト（text / tspan / title、初期・遅延）', async () => {
  // SVGElement.tagName は HTML 要素と違って小文字のまま（'svg'）。
  // SKIP_TAGS のようなタグ名判定を大文字キーで書くと、ここで判定漏れが起きうる。
  const page = await openPage(H.BASE + '/svg.html');
  await page.waitForTimeout(700);

  const chart = await page.evaluate(() => document.getElementById('chart').outerHTML);
  const slot = await page.evaluate(() => document.getElementById('slot').innerHTML);
  const combined = chart + slot;

  for (const s of H.SECRET_LIST) expect(combined).not.toContain(s);
  expect(combined).toContain('█');

  await expectNoLeaks(page);
  await page.close();
});

test('仮想スクロール: DOM要素を使い回す実装（react-window 等のパターン）', async () => {
  // 新しい要素を追加するのではなく、固定プールの要素の textContent と
  // transform だけを書き換える方式。無限スクロールのテストとは経路が異なる
  // （あちらは addedNodes、こちらは characterData のみ）。
  const page = await openPage(H.BASE + '/virtualized.html');
  await page.waitForLoadState('load');
  await page.waitForTimeout(150);

  const viewport = page.locator('#viewport');
  for (let i = 0; i < 10; i++) {
    await viewport.evaluate((el, dy) => {
      el.scrollTop += dy;
    }, 350);
    await page.waitForTimeout(70);
  }
  await page.waitForTimeout(150);

  const text = await page.evaluate(() => document.getElementById('viewport').innerText);
  for (const s of H.SECRET_LIST) expect(text).not.toContain(s);
  expect(text).toContain('█');

  await expectNoLeaks(page);
  await page.close();
});

test('バッチ更新: 1タスクで散在する書き換え・アンマウント・新規マウントが同時に起きる', async () => {
  const page = await openPage(H.BASE + '/batched.html');
  await page.waitForTimeout(500);

  const text = await bodyText(page);
  for (const s of H.SECRET_LIST) expect(text).not.toContain(s);
  // 書き換え・新規マウントの両方が実際に走ったことの確認
  expect(text).toContain('█');
  expect(text).toContain('mounted #9');

  await expectNoLeaks(page);
  await page.close();
});

test('open な shadow root（初期・遅延・入れ子）', async () => {
  const page = await openPage(H.BASE + '/shadow.html');
  await page.waitForTimeout(1200);

  const texts = await page.evaluate(() => {
    const out = [];
    const visit = (root) => {
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) {
          out.push(el.shadowRoot.textContent);
          visit(el.shadowRoot);
        }
      }
    };
    visit(document);
    return out;
  });

  expect(texts.length, 'shadow root が見つからない').toBeGreaterThanOrEqual(4);
  const joined = texts.join('\n');
  for (const s of H.SECRET_LIST) expect(joined).not.toContain(s);
  expect(joined).toContain('█');

  await expectNoLeaks(page);
  await page.close();
});

test('same-origin iframe（初期・遅延・srcdoc）', async () => {
  const page = await openPage(H.BASE + '/iframe.html');
  await page.waitForTimeout(1200);

  const frames = page.frames().filter((f) => f !== page.mainFrame());
  expect(frames.length, 'iframe が読み込まれていない').toBeGreaterThanOrEqual(3);

  for (const frame of frames) {
    const text = await frame.evaluate(() => document.body.innerText);
    for (const s of H.SECRET_LIST) expect(text, `frame ${frame.url()}`).not.toContain(s);
  }

  await expectNoLeaks(page);
  await page.screenshot({ path: path.join(SHOTS, 'iframe.png') });
  await page.close();
});

test('属性だけに入っている場合（title / alt / placeholder / aria-label）', async () => {
  const page = await openPage(H.BASE + '/attrs.html');
  await page.waitForTimeout(700);

  const attrs = await page.evaluate(() => ({
    title: document.getElementById('t').getAttribute('title'),
    alt: document.getElementById('i').getAttribute('alt'),
    placeholder: document.getElementById('p').getAttribute('placeholder'),
    ariaLabel: document.getElementById('a').getAttribute('aria-label'),
    lateTitle: document.getElementById('late').getAttribute('title')
  }));

  for (const [key, value] of Object.entries(attrs)) {
    for (const s of H.SECRET_LIST) expect(value, key).not.toContain(s);
    expect(value, key).toContain('█');
  }

  // neutralizeLinks は既定で off なので href は触らない（リンクを壊さない）
  const href = await page.evaluate(() => document.getElementById('link').getAttribute('href'));
  expect(href).toContain(H.SECRETS.email);

  await page.close();
});

test('入力欄は値を壊さずにぼかす', async () => {
  const page = await openPage(H.BASE + '/inputs.html');
  await page.waitForTimeout(600);

  // ユーザーが打ち込む経路も試す
  await page.fill('#typed', H.SECRETS.name);
  await page.waitForTimeout(150);

  const state = await page.evaluate(() => {
    const read = (id) => {
      const el = document.getElementById(id);
      const st = getComputedStyle(el);
      return {
        value: 'value' in el ? el.value : el.textContent,
        blurred: !!(st.filter && st.filter !== 'none')
      };
    };
    return {
      prefilled: read('prefilled'),
      area: read('area'),
      scripted: read('scripted'),
      typed: read('typed'),
      innocent: read('innocent'),
      editable: read('editable'),
      lateArea: read('late-area')
    };
  });

  // 値そのものは書き換えない（フォーム送信を壊さないため）
  expect(state.prefilled.value).toBe(H.SECRETS.name);
  expect(state.area.value).toContain(H.SECRETS.address);
  expect(state.typed.value).toBe(H.SECRETS.name);
  // 後から差し込まれた textarea は childList 記録としてテキストノードが直接届く。
  // ここを素通りさせると、ユーザーの入力が █ に置き換わったままフォーム送信される。
  expect(state.lateArea.value, '後から足した textarea の値が書き換えられている').toContain(
    H.SECRETS.address
  );
  expect(state.lateArea.blurred, '後から足した textarea').toBe(true);

  // ヒットしたものはぼかされている
  expect(state.prefilled.blurred, 'prefilled').toBe(true);
  expect(state.area.blurred, 'textarea').toBe(true);
  expect(state.scripted.blurred, 'JS で value を入れた input').toBe(true);
  expect(state.typed.blurred, 'ユーザーが打ち込んだ input').toBe(true);
  expect(state.editable.blurred, 'contenteditable').toBe(true);

  // 関係ない入力欄は触らない
  expect(state.innocent.blurred, 'innocent はぼかしてはいけない').toBe(false);
  expect(state.innocent.value).toBe('通常の入力値');

  await expectNoLeaks(page);
  await page.screenshot({ path: path.join(SHOTS, 'inputs.png') });
  await page.close();
});

test('JS から value を入れられた入力欄が、次の描画までにぼける', async () => {
  // element.value への代入は DOM 変化もイベントも起こさない。変更契機を待つ作りだと
  // 次に何か起きるまで平文のまま出続ける（実測で 300ms 以上あった）。
  // rAF は描画の直前に必ず走るので、そこで見ていれば代入から描画までの間に割り込める。
  const page = await openPage(H.BASE + '/inputs.html');
  await page.waitForTimeout(400);

  const result = await page.evaluate((secret) => {
    return new Promise((resolve) => {
      const el = document.getElementById('runtime');
      el.value = secret;
      let frames = 0;
      const check = () => {
        frames++;
        const st = getComputedStyle(el);
        if (st.filter && st.filter !== 'none') {
          resolve({ frames, blurred: true });
          return;
        }
        if (frames >= 60) {
          resolve({ frames, blurred: false });
          return;
        }
        requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    });
  }, H.SECRETS.email);

  expect(result.blurred, '60フレーム経ってもぼけていない').toBe(true);
  // このプローブの rAF は拡張の sweep より後に登録されるとは限らないので 2 フレームまで許容する
  expect(result.frames, `ぼけるまでに ${result.frames} フレームかかった`).toBeLessThanOrEqual(2);

  await page.close();
});

test('SPA: pushState での画面切り替え', async () => {
  const page = await openPage(H.BASE + '/spa.html');
  await page.waitForLoadState('load');

  await page.click('#to-profile');
  await page.waitForTimeout(300);

  const text = await bodyText(page);
  for (const s of H.SECRET_LIST) expect(text).not.toContain(s);
  expect(text).toContain('█');
  expect(await page.title()).not.toContain(H.SECRETS.name);

  await page.click('#to-home');
  await page.waitForTimeout(150);
  await page.click('#to-profile');
  await page.waitForTimeout(300);

  await expectNoLeaks(page);
  await page.close();
});

test('サイトを無効にすると何もしない', async () => {
  await H.seedSettings(context, {
    ...H.TEST_SETTINGS,
    disabledSites: ['localhost']
  });

  const page = await context.newPage();
  await page.goto(H.BASE + '/static.html', { waitUntil: 'load' });
  const text = await bodyText(page);
  expect(text).toContain(H.SECRETS.name);
  expect(text).not.toContain('█');
  await page.close();

  // 他のテストに影響しないよう戻す
  await H.seedSettings(context);
});

test('拡張を無効にしてもページが隠れたままにならない', async () => {
  await H.seedSettings(context, { ...H.TEST_SETTINGS, enabled: false });

  const page = await context.newPage();
  await page.goto(H.BASE + '/static.html', { waitUntil: 'load' });
  const visible = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    return cs.visibility !== 'hidden' && parseFloat(cs.opacity) !== 0;
  });
  expect(visible, 'ブラックアウトが解除されていない').toBe(true);
  await page.close();

  await H.seedSettings(context);
});
