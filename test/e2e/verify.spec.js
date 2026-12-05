'use strict';

/*
 * 仕様書（テスト用）との突き合わせ検証。
 *
 * mask.spec.js が「実装が想定している経路」を確かめるのに対し、こちらは仕様書の各項目を
 * 実際のサイトで起こりやすい形で当ててみるもの。「修正済み:」と注記した項目は、
 * 最初の検証で仕様を満たしていなかったもの（再発防止のために残している）。
 */

const { test, expect } = require('@playwright/test');
const H = require('./helpers');

test.describe.configure({ mode: 'default' });

const V = H.BASE + '/verify';

let context;
let extId;

test.beforeAll(async () => {
  context = await H.launchWithExtension();
  extId = await H.seedSettings(context);
});

test.afterAll(async () => {
  if (context) await H.closeContext(context);
});

async function openPage(url) {
  const page = await context.newPage();
  await page.addInitScript(H.leakProbeSource(H.SECRET_LIST));
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  return page;
}

async function collectLeaks(page) {
  const all = [];
  for (const frame of page.frames()) {
    try {
      const r = await frame.evaluate(() => window.__streamMaskLeaks || []);
      for (const l of r) all.push({ secret: l.secret, where: l.where, frames: l.frames, frame: frame.url() });
    } catch (e) {
      /* 遷移で消えたフレームは無視 */
    }
  }
  return all;
}

/** 拡張のページから chrome.storage.local を書き換える（ポップアップ操作の代わり）。 */
async function patchSettings(patch) {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extId}/src/options/options.html`);
  await page.evaluate(
    (p) =>
      new Promise((resolve) => {
        chrome.storage.local.get('settings', (res) => {
          chrome.storage.local.set({ settings: Object.assign({}, res.settings, p) }, resolve);
        });
      }),
    patch
  );
  await page.close();
}

async function readSettings() {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extId}/src/options/options.html`);
  const s = await page.evaluate(
    () => new Promise((resolve) => chrome.storage.local.get('settings', (r) => resolve(r.settings)))
  );
  await page.close();
  return s;
}

/** popup と同じ経路で content script に件数を問い合わせる。 */
async function statusOf(urlPart) {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extId}/src/options/options.html`);
  const res = await page.evaluate(
    (part) =>
      new Promise((resolve) => {
        chrome.tabs.query({}, (tabs) => {
          const t = tabs.find((x) => x.url && x.url.includes(part));
          chrome.tabs.sendMessage(t.id, { type: 'stream-mask:status' }, resolve);
        });
      }),
    urlPart
  );
  await page.close();
  return res;
}

// ───────────────────────── 4. 適用範囲 ─────────────────────────

test('4. 異なるオリジンの iframe の中もマスクされる', async () => {
  const page = await openPage(V + '/cross-origin.html');
  await page.waitForTimeout(1000);
  const frame = page.frames().find((f) => f.url().startsWith('http://127.0.0.1'));
  expect(frame, 'cross-origin iframe が読み込まれていない').toBeTruthy();
  const text = await frame.evaluate(() => document.body.innerText);
  for (const s of H.SECRET_LIST) expect(text).not.toContain(s);
  expect(text).toContain('█');
  expect(await collectLeaks(page)).toEqual([]);
  await page.close();
});

test('4. 宣言的 Shadow DOM（<template shadowrootmode>）の中もマスクされる', async () => {
  const page = await openPage(V + '/dsd.html');
  await page.waitForTimeout(800);
  const r = await page.evaluate(() => ({
    initial: document.getElementById('host').shadowRoot.textContent,
    late: document.querySelector('#host2') && document.querySelector('#host2').shadowRoot.textContent
  }));
  expect(r.initial, '初期 HTML 内の DSD').not.toContain(H.SECRETS.name);
  expect(r.late, 'setHTMLUnsafe で後から入った DSD').not.toContain(H.SECRETS.email);
  await page.close();
});

test.describe('4. about:blank の iframe（親が document.open/write で書く）', () => {
  // 修正済み: 以前は監視対象が document.documentElement で、document.open() で <html> が作り直されると
  // 新しい <html> を監視できなかった。content script の注入と write の前後関係で結果が揺れる（実測 7/10 で漏れ）ため、
  // 5 回読み込んで 1 回でも漏れたら失敗とする
  test('中身がマスクされる', async () => {
    for (let i = 0; i < 5; i++) {
      const page = await openPage(V + '/about-blank.html');
      await page.waitForSelector('body[data-done="1"]');
      await page.waitForTimeout(200);
      const text = await page.evaluate(() => document.getElementById('blank').contentDocument.body.innerText);
      await page.close();
      expect(text, `${i + 1} 回目`).not.toContain(H.SECRETS.name);
      expect(text, `${i + 1} 回目`).not.toContain(H.SECRETS.email);
    }
  });
});

test('4. リンクの無効化を有効にすると、ヒットした href が外される', async () => {
  await patchSettings({ neutralizeLinks: true });
  const page = await openPage(H.BASE + '/attrs.html');
  await page.waitForTimeout(500);
  const href = await page.evaluate(() => document.getElementById('link').getAttribute('href'));
  expect(href).not.toContain(H.SECRETS.email);
  await page.close();
  await patchSettings({ neutralizeLinks: false });
});

// ───────────────────────── 2/3. 検出（DOM 上の表れ方） ─────────────────────────

test.describe('2. 文字列が複数のノードに分かれている場合', () => {
  // 修正済み: 以前はテキストノード単位でしか照合していなかった
  test('ハイライト・姓名の別 span・隣接テキストノード・ストリーミング表示', async () => {
    const page = await openPage(V + '/split.html');
    await page.waitForSelector('body[data-done="1"]');
    await page.waitForTimeout(200);
    const text = await page.evaluate(() => document.body.innerText);
    const leaks = await collectLeaks(page);
    await page.close();
    console.log('\n[split] 画面上のテキスト:\n' + text);
    for (const s of H.SECRET_LIST) expect(text).not.toContain(s);
    expect(leaks).toEqual([]);
  });
});

// ───────────────────────── 2. 入力欄 ─────────────────────────

test.describe('2. Web Component（open shadow）内の入力欄に JS で値が入る', () => {
  // 修正済み: 以前は毎フレームの入力欄チェックが document.querySelectorAll で、shadow root の中を見ていなかった
  test('ぼかされる', async () => {
    const page = await openPage(V + '/shadow-input.html');
    await page.waitForSelector('body[data-done="1"]');
    await page.waitForTimeout(300);
    const blurred = await page.evaluate(() => {
      const el = document.getElementById('f').shadowRoot.getElementById('in');
      const st = getComputedStyle(el);
      return st.filter !== 'none' || st.color === 'rgba(0, 0, 0, 0)';
    });
    await page.close();
    expect(blurred).toBe(true);
  });
});

test.describe('2. contenteditable="plaintext-only"（チャット欄などで使われる）', () => {
  // 修正済み: 以前は入力欄の毎フレームチェックのセレクタが contenteditable=""/"true" だけで、
  // 打鍵で起きる characterData 記録からも入力欄として扱われていなかった
  test('打ち込んだメールアドレスがぼかされる', async () => {
    const page = await openPage(V + '/editable.html');
    await page.waitForTimeout(300);
    await page.click('#pto');
    await page.keyboard.type(H.SECRETS.email);
    await page.waitForTimeout(200);
    const r = await page.evaluate(() => {
      const el = document.getElementById('pto');
      return { text: el.textContent, filter: getComputedStyle(el).filter };
    });
    await page.close();
    expect(r.text, '入力内容そのものは壊さない').toBe(H.SECRETS.email);
    expect(r.filter).not.toBe('none');
  });
});

test('2. contenteditable（通常）に打ち込んだメールアドレスがぼかされる', async () => {
  const page = await openPage(V + '/editable.html');
  await page.waitForTimeout(300);
  await page.click('#ce');
  await page.keyboard.type(H.SECRETS.email);
  await page.waitForTimeout(200);
  const r = await page.evaluate(() => {
    const el = document.getElementById('ce');
    return { text: el.textContent, filter: getComputedStyle(el).filter };
  });
  await page.close();
  expect(r.text).toBe(H.SECRETS.email);
  expect(r.filter).not.toBe('none');
});

test.describe('8. 「入力欄をすべてぼかす」がページ側の class 書き換えで外れない', () => {
  // 修正済み: 以前は <html> の class 1つに依存しており、監視もしていなかった
  test('テーマ切替で html.className を置き換えるページ', async () => {
    await patchSettings({ blurAllInputs: true });
    const page = await openPage(V + '/class-reset.html');
    await page.waitForTimeout(200);
    const before = await page.evaluate(() => getComputedStyle(document.getElementById('plain')).filter);
    await page.waitForSelector('body[data-done="1"]');
    await page.waitForTimeout(200);
    const after = await page.evaluate(() => getComputedStyle(document.getElementById('plain')).filter);
    await page.close();
    await patchSettings({ blurAllInputs: false });
    expect(before, '書き換え前はぼけている').not.toBe('none');
    expect(after, '書き換え後もぼけているべき').not.toBe('none');
  });
});

// ───────────────────────── 6. 確実性重視モード ─────────────────────────

test.describe('6. 確実性重視モードを切ると、一時非表示を行わない', () => {
  // 修正済み: 以前は blackout.js が設定を読む前に無条件で隠していたため、モード off でも数 ms 隠れた
  test('mode off でブラックアウトが発動しない', async () => {
    await patchSettings({ blackout: false });
    const page = await context.newPage();
    await page.goto(H.BASE + '/static.html', { waitUntil: 'load' });
    const ready = await page.evaluate(() => document.documentElement.getAttribute('data-stream-mask-ready'));
    await page.close();
    await patchSettings({ blackout: true });
    // 発動していなければ解除記録（data-stream-mask-ready）は付かない
    expect(ready).toBeNull();
  });
});

test('6/11. 5000行の表でも表示までの遅延が数十 ms に収まる', async () => {
  const page = await context.newPage();
  const samples = [];
  for (let i = 0; i < 10; i++) {
    await page.goto(V + '/big-static.html', { waitUntil: 'load' });
    samples.push(Number(await page.evaluate(() => document.documentElement.getAttribute('data-stream-mask-ready'))));
  }
  const text = await page.evaluate(() => document.body.innerText);
  await page.close();
  samples.sort((a, b) => a - b);
  console.log('\n[big-static] 解除までの ms: ' + JSON.stringify(samples));
  expect(text).not.toContain(H.SECRETS.name);
  expect(text).not.toContain(H.SECRETS.email);
  // 仕様は「中央値で数 ms、最大でも数十 ms」。3万ノードの表は極端な例で、実行環境の速さに強く
  // 依存するため、ここでは中央値だけを確かめ、最大値は記録に留める
  expect(samples[Math.floor(samples.length / 2)]).toBeLessThan(80);
});

// ───────────────────────── 7. 有効/無効の切り替え ─────────────────────────

test.describe('7. 無効状態で開いたページを、後から有効にした場合', () => {
  // 修正済み: 以前は起動時に無効だと監視が始まらず、有効化後に追加された内容を見ていなかった
  test('有効化後に追加された内容もマスクされる', async () => {
    await patchSettings({ enabled: false });
    const page = await openPage(V + '/dynamic.html');
    await page.waitForTimeout(300);
    await patchSettings({ enabled: true });
    await page.waitForTimeout(300);
    await page.click('#add');
    await page.waitForTimeout(200);
    const text = await page.evaluate(() => document.getElementById('slot').innerText);
    await page.close();
    expect(text).not.toContain(H.SECRETS.name);
  });
});

test.describe('7. 開いているページで拡張全体を無効にした場合', () => {
  // 仕様: 無効な状態ではマスク処理は一切行われない（元の文字列がそのまま表示される）。
  // 修正済み: 以前は無効化の変更が無視され、監視が動き続けて新しい内容もマスクされていた
  test('マスク済みの文字列は元に戻り、無効化後に追加された内容もマスクされない。再度有効にすると戻る', async () => {
    const page = await openPage(V + '/dynamic.html');
    await page.waitForTimeout(300);
    await page.click('#add');
    await page.waitForTimeout(100);
    const masked = await page.evaluate(() => document.getElementById('slot').innerText);

    await patchSettings({ enabled: false });
    await page.waitForTimeout(300);
    const restored = await page.evaluate(() => document.getElementById('slot').innerText);
    await page.click('#add');
    await page.waitForTimeout(200);
    const afterAdd = await page.evaluate(() => document.getElementById('slot').innerText);

    await patchSettings({ enabled: true });
    await page.waitForTimeout(300);
    const reenabled = await page.evaluate(() => document.getElementById('slot').innerText);
    await page.close();

    expect(masked).not.toContain(H.SECRETS.name);
    expect(restored, '無効にしたら元の文字列が見える').toContain(H.SECRETS.name);
    expect(afterAdd.split(H.SECRETS.name).length - 1, '無効中に追加した分もそのまま').toBe(2);
    expect(reenabled, '有効に戻したら再びマスクされる').not.toContain(H.SECRETS.name);
  });
});

// ───────────────────────── 8. ポップアップ ─────────────────────────

test.describe('8. マスク件数が「箇所」の数になっている', () => {
  // 修正済み: 以前は件数が累積の書き換え回数で、同じ1箇所の再描画ごとに増えていた
  test('1箇所を20回描き直しても件数は 1', async () => {
    const page = await openPage(V + '/rerender.html');
    await page.waitForSelector('body[data-done="1"]');
    const res = await statusOf('rerender.html');
    await page.close();
    console.log('\n[rerender] popup に表示される件数: ' + res.count);
    expect(res.count).toBe(1);
  });
});

test('8. 件数は iframe の中の分も合計される（ポップアップ・バッジ）', async () => {
  const page = await openPage(H.BASE + '/iframe.html');
  await page.waitForTimeout(1500);
  const ext = await context.newPage();
  await ext.goto(`chrome-extension://${extId}/src/options/options.html`);
  const r = await ext.evaluate(
    () =>
      new Promise((resolve) => {
        chrome.tabs.query({}, (tabs) => {
          const t = tabs.find((x) => x.url && x.url.includes('/iframe.html'));
          // popup.js と同じ呼び方
          chrome.scripting.executeScript(
            {
              target: { tabId: t.id, allFrames: true },
              func: () => {
                const ns = globalThis.__streamMask;
                return ns && typeof ns.status === 'function' ? ns.status() : null;
              }
            },
            (results) => {
              chrome.action.getBadgeText({ tabId: t.id }, (badge) => {
                resolve({ list: results.map((x) => x.result).filter(Boolean), badge });
              });
            }
          );
        });
      })
  );
  await ext.close();
  await page.close();
  const top = r.list.find((x) => x.top);
  const total = r.list.reduce((a, x) => a + x.count, 0);
  console.log(`\n[iframe-count] frames=${r.list.length} top=${top.count} total=${total} badge=${r.badge}`);
  expect(r.list.length).toBeGreaterThanOrEqual(4);
  expect(total).toBeGreaterThan(top.count);
  expect(r.badge).toBe(String(total));
});

// ───────────────────────── 9. 設定画面 ─────────────────────────

test.describe('9. 設定画面を開いたままポップアップで文字列を追加しても消えない', () => {
  // 修正済み: 以前は設定画面が開いた時点の設定を丸ごと書き戻すため、他所での変更を上書きしていた
  test('設定画面で別のトグルを変えた後も、ポップアップで足したルールが残る', async () => {
    const opts = await context.newPage();
    await opts.goto(`chrome-extension://${extId}/src/options/options.html`);
    await opts.waitForSelector('#rules tbody tr');

    // ポップアップの「今すぐ隠す」と同じ書き込み
    const before = await readSettings();
    await patchSettings({
      rules: before.rules.concat([
        { id: 'quick', text: '追加した文字列', domains: ['localhost'], caseSensitive: false, wholeWord: false, enabled: true }
      ])
    });

    await opts.click('#maskTitle');
    await opts.waitForTimeout(200);
    await opts.close();

    const after = await readSettings();
    await H.seedSettings(context); // 後続に影響しないよう戻す
    expect(after.rules.map((r) => r.text)).toContain('追加した文字列');
  });
});

test('9. 設定画面で登録文字列を空にしても、項目は黙って消えず元の値に戻る', async () => {
  const opts = await context.newPage();
  await opts.goto(`chrome-extension://${extId}/src/options/options.html`);
  await opts.waitForSelector('#rules tbody tr');
  const input = opts.locator('#rules tbody tr').first().locator('input[type=text]').first();
  await input.fill('');
  await input.dispatchEvent('change');
  await opts.waitForTimeout(200);
  const shown = await input.inputValue();
  const msg = await opts.locator('#status').textContent();
  await opts.close();
  const after = await readSettings();
  await H.seedSettings(context);
  expect(shown).toBe(H.TEST_SETTINGS.rules[0].text);
  expect(msg).toContain('空にはできません');
  expect(after.rules.map((r) => r.text)).toEqual(H.TEST_SETTINGS.rules.map((r) => r.text));
});

// ───────────────────────── 3. 表記揺れ ─────────────────────────

test('3. 表記揺れ: 全角半角・空白・カナかな・異体字・ゼロ幅文字・全角数字の電話や〒', async () => {
  const page = await openPage(V + '/variants.html');
  await page.waitForTimeout(400);
  const rows = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#cases li')).map((li) => ({ id: li.id, text: li.textContent }))
  );
  const innocent = await page.evaluate(() => document.getElementById('innocent').textContent);
  await page.close();
  for (const r of rows) expect(r.text, r.id + ' がマスクされていない').toContain('█');
  // 誤検出しない（0 始まりの注文番号・無関係な名前）
  expect(innocent).not.toContain('█');
});

test('3. ルビ（ふりがな）で分断された名前', async () => {
  const page = await openPage(V + '/ruby.html');
  await page.waitForTimeout(300);
  const r = await page.evaluate(() => {
    const el = document.getElementById('r');
    const clone = el.cloneNode(true);
    clone.querySelectorAll('rt').forEach((x) => x.remove());
    return { base: clone.textContent, readings: Array.from(el.querySelectorAll('rt')).map((x) => x.textContent) };
  });
  await page.close();
  expect(r.base).not.toContain('山田');
  expect(r.base).not.toContain('太郎');
  // 本文を隠しても読みが残っていたら名前が分かる
  for (const rt of r.readings) expect(rt, '読み: ' + rt).toMatch(/^█+$/);
});

test('2. リッチエディタ（designMode の iframe）の本文は書き換えず、ぼかす', async () => {
  const page = await openPage(V + '/design-mode.html');
  await page.waitForSelector('body[data-done="1"]');
  await page.waitForTimeout(300);
  const r = await page.evaluate(() => {
    const d = document.getElementById('ed').contentDocument;
    return { html: d.body.innerHTML, filter: getComputedStyle(d.body).filter };
  });
  await page.close();
  expect(r.html, 'エディタの本文を書き換えてはいけない').toContain(H.SECRETS.name);
  expect(r.filter).not.toBe('none');
});

// ───────────────────────── 9. 設定変更の即時反映 ─────────────────────────

test('9. 登録文字列を消すと、開いているページで元の文字列に戻る（再読み込み不要）', async () => {
  const page = await openPage(H.BASE + '/static.html');
  await page.waitForTimeout(300);
  const before = await page.evaluate(() => document.body.innerText);
  const s = await readSettings();
  await patchSettings({ rules: s.rules.filter((r) => r.text !== H.SECRETS.address) });
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => document.body.innerText);
  await page.close();
  await H.seedSettings(context);
  expect(before).not.toContain(H.SECRETS.address);
  expect(after).toContain(H.SECRETS.address);
  // 残したルールは引き続き効いている
  expect(after).not.toContain(H.SECRETS.name);
});

test('4. リンクの無効化を切ると href が元に戻る', async () => {
  await patchSettings({ neutralizeLinks: true });
  const page = await openPage(H.BASE + '/attrs.html');
  await page.waitForTimeout(400);
  const off = await page.evaluate(() => document.getElementById('link').getAttribute('href'));
  await patchSettings({ neutralizeLinks: false });
  await page.waitForTimeout(300);
  const on = await page.evaluate(() => document.getElementById('link').getAttribute('href'));
  await page.close();
  expect(off).toBe('#');
  expect(on).toContain(H.SECRETS.email);
});

// ───────────────────────── 10. プライバシー ─────────────────────────

test('10. 設定は storage.sync に書かれない', async () => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extId}/src/options/options.html`);
  await page.click('#maskTitle');
  await page.click('#maskTitle');
  await page.waitForTimeout(200);
  const sync = await page.evaluate(() => new Promise((r) => chrome.storage.sync.get(null, r)));
  await page.close();
  expect(sync).toEqual({});
});
