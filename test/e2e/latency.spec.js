'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const H = require('./helpers');

test.describe.configure({ mode: 'serial' });

const RUNS = Number(process.env.LATENCY_RUNS || 15);
const OUT = path.resolve(__dirname, '../../test-results/latency.json');

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function summarize(values) {
  const s = [...values].sort((a, b) => a - b);
  return {
    runs: s.length,
    min: s[0],
    median: percentile(s, 50),
    p95: percentile(s, 95),
    max: s[s.length - 1],
    mean: Math.round((s.reduce((a, b) => a + b, 0) / s.length) * 10) / 10
  };
}

test('ブラックアウトの解除までにかかる時間を測る', async () => {
  const context = await H.launchWithExtension();
  try {
    await H.seedSettings(context);
    const page = await context.newPage();

    const samples = { static: [], scroll: [] };
    // 初回は拡張の起動コストが乗るので捨てる
    await page.goto(H.BASE + '/static.html', { waitUntil: 'load' });

    for (let i = 0; i < RUNS; i++) {
      for (const name of ['static', 'scroll']) {
        await page.goto(H.BASE + `/${name}.html`, { waitUntil: 'load' });
        const ms = await H.revealDelay(page);
        expect(ms, 'ブラックアウトが解除されていない').not.toBeNull();
        samples[name].push(ms);
      }
    }

    const report = {
      measuredAt: new Date().toISOString(),
      note: 'document_start でページを隠してから、初回スキャン完了で表示を戻すまでの ms',
      static: summarize(samples.static),
      scroll: summarize(samples.scroll)
    };

    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
    console.log('\n遅延計測 (ms):\n' + JSON.stringify(report, null, 2));

    // 仕様: 中央値で数 ms、最大でも数十 ms 程度
    for (const name of ['static', 'scroll']) {
      expect(report[name].median, name + ': 中央値が仕様より大きい').toBeLessThan(20);
      expect(report[name].max, name + ': 最大値が仕様より大きい').toBeLessThan(100);
    }

    await page.close();
  } finally {
    await H.closeContext(context);
  }
});

test('確実性重視モードを切ると、一時非表示を一切行わない', async () => {
  const context = await H.launchWithExtension();
  try {
    await H.seedSettings(context, { ...H.TEST_SETTINGS, blackout: false });
    const page = await context.newPage();
    for (let i = 0; i < 5; i++) {
      await page.goto(H.BASE + '/static.html', { waitUntil: 'load' });
      // blackout.js が注入されていなければ、解除の記録（data-stream-mask-ready）は付かない
      const ready = await page.evaluate(() => document.documentElement.getAttribute('data-stream-mask-ready'));
      expect(ready, 'モード off なのにブラックアウトが発動した').toBeNull();
    }

    // 切っていてもマスク自体は効いている
    const text = await page.evaluate(() => document.body.innerText);
    expect(text).not.toContain(H.SECRETS.name);

    // 戻せばまた発動する
    await H.seedSettings(context, H.TEST_SETTINGS);
    await page.goto(H.BASE + '/static.html', { waitUntil: 'load' });
    expect(await H.revealDelay(page)).not.toBeNull();

    await page.close();
  } finally {
    await H.closeContext(context);
  }
});
