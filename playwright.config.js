'use strict';

const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './test/e2e',
  testMatch: '**/*.spec.js',
  // 拡張入りの persistent context を各テストで起動するため、並列にはしない
  fullyParallel: false,
  workers: 1,
  timeout: 90000,
  expect: { timeout: 10000 },
  reporter: [['list']],
  outputDir: 'test-results/artifacts',
  webServer: {
    command: 'node test/e2e/server.js',
    port: Number(process.env.PORT || 8899),
    reuseExistingServer: true,
    stdout: 'ignore'
  }
});
