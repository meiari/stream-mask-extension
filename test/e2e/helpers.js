'use strict';

const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { chromium } = require('@playwright/test');

const EXT_PATH = path.resolve(__dirname, '../..');
const BASE = 'http://localhost:' + (process.env.PORT || 8899);

/** フィクスチャに埋め込んである、絶対に画面に出てはいけない文字列。 */
const SECRETS = {
  name: '山田太郎',
  address: '架空県架空市架空町9-9-9',
  email: 'taro.yamada@example.com',
  card: '4242 4242 4242 4242',
  phone: '090-1234-5678'
};

const SECRET_LIST = Object.values(SECRETS);

/** 登録ルール。パターン検出（メール・カード・電話）は既定で拾われる。 */
const TEST_SETTINGS = {
  version: 1,
  enabled: true,
  blackout: true,
  blackoutTimeoutMs: 3000,
  blurAllInputs: false,
  maskTitle: true,
  neutralizeLinks: false,
  disabledSites: [],
  patterns: { creditCard: true, email: true, phoneJP: true, postalJP: true, postalLoose: false, myNumber: false },
  rules: [
    { id: 'r1', text: SECRETS.name, domains: [], caseSensitive: false, wholeWord: false, enabled: true },
    { id: 'r2', text: SECRETS.address, domains: [], caseSensitive: false, wholeWord: false, enabled: true }
  ]
};

/**
 * 毎フレーム走査プローブ。
 *
 * 連続スクリーンショット＋OCR ではなくこれを使う理由:
 *   スクショは撮った瞬間しか見ておらず、フレーム間の一瞬の露出を取りこぼす。
 *   rAF で synthetic fixture の DOM 状態を継続的に観測する。
 *   DOM ベースのプローブなので、実際のピクセル・配信キャプチャ・未対応要素を網羅しない。
 *
 * ブラックアウト中（html が visibility:hidden / opacity:0）は実際には何も見えていないので
 * 露出として数えない。入力欄は innerText に出ないため value を個別に見る。
 */
function leakProbeSource(secrets) {
  return `(() => {
    const SECRETS = ${JSON.stringify(secrets)};
    const t0 = performance.now();
    window.__streamMaskLeaks = [];
    window.__streamMaskFrames = 0;

    const hasSecret = (s) => {
      if (!s) return null;
      for (const sec of SECRETS) if (s.includes(sec)) return sec;
      return null;
    };

    // 同じ露出をフレームごとに積み上げると読めなくなるので、1件にまとめて継続時間を持たせる
    const seenLast = new Map();
    const confirmed = new Map();

    const now = () => Math.round(performance.now() - t0);

    const record = (secret, where) => {
      const key = where + '|' + secret;
      const hit = confirmed.get(key);
      if (hit) {
        hit.lastAt = now();
        hit.frames++;
        return;
      }
      const entry = { secret, where, at: now(), lastAt: now(), frames: 1 };
      confirmed.set(key, entry);
      window.__streamMaskLeaks.push(entry);
    };

    /*
     * input の value だけは1フレーム待ってから確定させる。
     *
     * テキストは MutationObserver（microtask）で、描画よりずっと前に置換される。
     * ところが input の value は DOM 変化もイベントも起こさないため、拡張側は rAF で拾っている。
     * rAF コールバックは登録順に走り、このプローブの方が先に登録されているので、
     * 同じフレーム内では「まだ素のまま」に見える。が、そのフレームの描画は
     * 全 rAF コールバックが終わってからなので、実際には画面に出ていない。
     * 「次のフレームでもまだ素のまま」なら、そのフレームは確かに素のまま描画されている。
     */
    const recordDeferred = (secret, where, seenNow) => {
      const key = where + '|' + secret;
      seenNow.add(key);
      if (seenLast.has(key)) record(secret, where);
      else seenLast.set(key, now());
    };

    // innerText が shadow root の中まで拾うかはブラウザ依存なので、明示的に集める
    const shadowText = () => {
      let s = '';
      const visit = (root) => {
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot) {
            s += '\\n' + el.shadowRoot.textContent;
            visit(el.shadowRoot);
          }
        }
      };
      visit(document);
      return s;
    };

    const tick = () => {
      window.__streamMaskFrames++;
      const seenNow = new Set();
      try {
        // タブ名はブラウザ UI に出るので、ページが隠れていても露出になる
        const inTitle = hasSecret(document.title);
        if (inTitle) record(inTitle, 'title');

        const root = document.documentElement;
        if (root) {
          const cs = getComputedStyle(root);
          const blackedOut = cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0;
          if (!blackedOut) {
            // ぼかされている要素の中身は読めないので、露出から差し引く。
            // ただし「印が付いているだけ」を信用せず、実際に filter が効いていることを確かめる。
            let text = root.innerText;
            for (const el of document.querySelectorAll('[data-stream-mask-blur]')) {
              const st = getComputedStyle(el);
              if (!st.filter || st.filter === 'none') continue;
              const t = el.innerText || el.textContent;
              if (t) text = text.split(t).join('');
            }
            const inText = hasSecret(text);
            if (inText) record(inText, 'text');

            const inShadow = hasSecret(shadowText());
            if (inShadow) record(inShadow, 'shadow');

            for (const el of document.querySelectorAll('input,textarea')) {
              const inValue = hasSecret(el.value);
              if (!inValue) continue;
              const st = getComputedStyle(el);
              const masked = (st.filter && st.filter !== 'none') || st.color === 'rgba(0, 0, 0, 0)';
              if (!masked) recordDeferred(inValue, 'input-value', seenNow);
            }
          }
        }
      } catch (e) {
        /* 遷移中は握りつぶす */
      }
      // 今フレームで見えなかった候補は取り下げる（描画される前に隠されたということ）
      for (const key of Array.from(seenLast.keys())) {
        if (!seenNow.has(key)) seenLast.delete(key);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  })();`;
}

/**
 * 拡張を読み込んだ persistent context を起動する。
 *
 * 拡張の読み込みには persistent context が必須（launch() では使えない）。また
 * headless_shell は拡張に対応していないので、フル版の chromium を使う。
 * CHROMIUM_PATH があればそれを優先する（環境に既にある実体を使い回すため）。
 */
async function launchWithExtension(options = {}) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stream-mask-'));
  const executablePath = process.env.CHROMIUM_PATH || undefined;
  const context = await chromium.launchPersistentContext(userDataDir, {
    ...(executablePath ? { executablePath } : { channel: 'chromium' }),
    headless: options.headless !== false,
    args: [`--disable-extensions-except=${EXT_PATH}`, `--load-extension=${EXT_PATH}`],
    ...options.contextOptions
  });
  context.__userDataDir = userDataDir;
  return context;
}

/** service worker の URL から拡張 ID を取り出す。 */
async function extensionId(context) {
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
  return sw.url().split('/')[2];
}

/** 拡張ページを開いて chrome.storage.local に設定を流し込む。 */
async function seedSettings(context, settings = TEST_SETTINGS) {
  const id = await extensionId(context);
  const page = await context.newPage();
  await page.goto(`chrome-extension://${id}/src/options/options.html`);
  await page.evaluate(
    (s) =>
      new Promise((resolve) => {
        chrome.storage.local.set({ settings: s }, resolve);
      }),
    settings
  );
  await waitForBlackoutSync(page, settings);
  await page.close();
  return id;
}

/**
 * background が blackout.js の登録を設定に合わせ終えるのを待つ。
 * 登録は storage の変更を受けて非同期に行われるため、直後にページを開くと古い登録で注入されうる。
 */
async function waitForBlackoutSync(page, settings) {
  const want = !!(settings.enabled !== false && settings.blackout !== false);
  await page.waitForTimeout(100);
  for (let i = 0; i < 50; i++) {
    const has = await page.evaluate(
      () =>
        new Promise((resolve) =>
          chrome.scripting.getRegisteredContentScripts({ ids: ['stream-mask-blackout'] }, (l) => resolve(l.length > 0))
        )
    );
    if (has === want) return;
    await page.waitForTimeout(50);
  }
  throw new Error('blackout の登録が設定に追従しない');
}

/** 露出ログを読む。 */
async function leaks(page) {
  return page.evaluate(() => ({
    leaks: window.__streamMaskLeaks || [],
    frames: window.__streamMaskFrames || 0
  }));
}

/** ブラックアウト解除までにかかった ms。ブラックアウトしていなければ null。 */
async function revealDelay(page) {
  const v = await page.evaluate(() => document.documentElement.getAttribute('data-stream-mask-ready'));
  return v === null ? null : Number(v);
}

async function closeContext(context) {
  const dir = context.__userDataDir;
  await context.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
}

module.exports = {
  BASE,
  EXT_PATH,
  SECRETS,
  SECRET_LIST,
  TEST_SETTINGS,
  leakProbeSource,
  launchWithExtension,
  extensionId,
  seedSettings,
  waitForBlackoutSync,
  leaks,
  revealDelay,
  closeContext
};
