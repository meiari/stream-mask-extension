# Third-party notices

## Scope

The MIT license in this repository covers original project code, documentation and synthetic test fixtures. It does not relicense third-party packages. The extension runtime ships only the files in `manifest.json` and `src/`; it has no third-party runtime dependencies.

React, Vue and Playwright are development dependencies. They are downloaded by npm for testing and are not copied into this repository or the extension archive. Keep their package license and notice files when redistributing any of those packages. Browser binaries downloaded separately by Playwright also have their own licenses.

The two screenshots under `docs/screenshots/` show this project's synthetic fixture page (`test/e2e/fixtures/verify/visual.html`). They contain test names, a fictional address, example-domain email addresses and sample number strings, not a capture of a personal account. No third-party fonts, datasets, photos, audio, video, icons or models are bundled.

## Direct dependencies

- [Playwright](https://github.com/microsoft/playwright): Apache-2.0. Its package includes `LICENSE` and `NOTICE`; those notices remain applicable.
- [React and React DOM](https://github.com/facebook/react): MIT.
- [Vue](https://github.com/vuejs/core): MIT.

The development dependency `source-map-js` is pinned to the compatible 1.2.2 security patch for [GHSA-68fv-2mgg-jv7q](https://github.com/advisories/GHSA-68fv-2mgg-jv7q). This dependency is not part of the extension runtime.

## Locked dependency inventory

Versions and license identifiers below were checked against the lockfile and installed package metadata. This is a licensing inventory, not a vulnerability or provenance certification. The dependencies retain the license files distributed in their npm packages.

| Package | Version | License | Package license file |
| --- | --- | --- | --- |
| `@babel/helper-string-parser` | 7.29.7 | MIT | `LICENSE` |
| `@babel/helper-validator-identifier` | 7.29.7 | MIT | `LICENSE` |
| `@babel/parser` | 7.29.9 | MIT | `LICENSE` |
| `@babel/types` | 7.29.8 | MIT | `LICENSE` |
| `@jridgewell/sourcemap-codec` | 1.6.0 | MIT | `LICENSE` |
| `@playwright/test` | 1.63.0 | Apache-2.0 | `LICENSE`, `NOTICE` |
| `@vue/compiler-core` | 3.5.43 | MIT | `LICENSE` |
| `@vue/compiler-dom` | 3.5.43 | MIT | `LICENSE` |
| `@vue/compiler-sfc` | 3.5.43 | MIT | `LICENSE` |
| `@vue/compiler-ssr` | 3.5.43 | MIT | `LICENSE` |
| `@vue/reactivity` | 3.5.43 | MIT | `LICENSE` |
| `@vue/runtime-core` | 3.5.43 | MIT | `LICENSE` |
| `@vue/runtime-dom` | 3.5.43 | MIT | `LICENSE` |
| `@vue/server-renderer` | 3.5.43 | MIT | `LICENSE` |
| `@vue/shared` | 3.5.43 | MIT | `LICENSE` |
| `csstype` | 3.2.3 | MIT | `LICENSE` |
| `entities` | 7.0.1 | BSD-2-Clause | `LICENSE` |
| `estree-walker` | 2.0.2 | MIT | `LICENSE` |
| `js-tokens` | 4.0.0 | MIT | `LICENSE` |
| `loose-envify` | 1.4.0 | MIT | `LICENSE` |
| `magic-string` | 0.30.21 | MIT | `LICENSE` |
| `nanoid` | 3.3.19 | MIT | `LICENSE` |
| `picocolors` | 1.1.1 | ISC | `LICENSE` |
| `playwright` | 1.63.0 | Apache-2.0 | `LICENSE`, `NOTICE` |
| `playwright-core` | 1.63.0 | Apache-2.0 | `LICENSE`, `NOTICE` |
| `postcss` | 8.5.28 | MIT | `LICENSE` |
| `react` | 18.3.1 | MIT | `LICENSE` |
| `react-dom` | 18.3.1 | MIT | `LICENSE` |
| `scheduler` | 0.23.2 | MIT | `LICENSE` |
| `source-map-js` | 1.2.2 | BSD-3-Clause | `LICENSE` |
| `vue` | 3.5.43 | MIT | `LICENSE` |
