# Stream Mask

An experimental Chrome extension that reduces the risk of showing personal information during screen sharing and livestreams. It masks matching page text, watches for DOM updates, and blurs matching form fields without replacing their values.

**Stream Mask cannot prevent every disclosure.** It is an additional precaution, not a security boundary or a guarantee of safe streaming. Read the [limitations and disclaimer](docs/DISCLAIMER.en.md) before use. [日本語の説明](README.ja.md) · [日本語の免責](docs/DISCLAIMER.md)

## What it does

- Register literal strings globally or for selected domains, with optional case sensitivity and word matching.
- Detect email addresses, Luhn-valid card-like numbers, Japanese phone numbers and postal codes. Japanese My Number detection is available but disabled by default.
- Normalize common Japanese text variations, including width, spacing, kana and selected character variants.
- Match text split across supported inline elements, including ruby annotations; watch dynamically inserted content and accessible open shadow roots.
- Mask page titles and selected text attributes. Optionally neutralize matching links.
- Temporarily hide a page during initial processing. A watchdog releases the page after a timeout, even if masking has not completed.
- Keep settings in `chrome.storage.local`, with manual JSON import and export.

The project explores how far a small, dependency-free extension can reduce accidental exposure on dynamic pages while leaving typed form values intact. The interface is currently in Japanese; the controls are explained below.

## Preview

These existing development screenshots show the project's synthetic fixture page, before and after masking. The names, addresses and example-domain email addresses are test data. They illustrate supported cases, not complete coverage of websites or capture software.

| Before | After |
| --- | --- |
| ![Synthetic test page before masking](docs/screenshots/visual-before.png) | ![The same synthetic test page with matching text masked and fields blurred](docs/screenshots/visual-after.png) |

There is no hosted extension demo or Chrome Web Store release linked here. Load the source locally to try it.

## Install

Use a current desktop Chrome or Chromium version with Manifest V3 support. No build step or npm installation is needed to load the extension.

1. Download and extract the repository, or clone it.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Select **Load unpacked** and choose the directory containing `manifest.json`.
4. Read the first-run notice, configure rules, then reload any pages that were already open.
5. Test the actual captured output before sharing your screen.

Chrome controls which sites the extension can access. Restricted browser pages and some embedded frames cannot be covered. File URLs and incognito use require separate user-granted access and have not been verified here.

## Basic use

Open the extension popup to enable or disable it for the current site, add a quick rule, or open settings. A quick rule is scoped to the current hostname when one is available. In settings, leave the domain field empty to apply a rule everywhere; `example.com` includes subdomains, while `*.example.com` matches subdomains only.

| Japanese label | Meaning |
| --- | --- |
| 拡張を有効にする | Enable the extension |
| このサイトで有効にする | Enable it on the current site |
| 確実性重視モード | Temporarily hide the page during initial processing; enabled by default |
| 入力欄をすべてぼかす | Blur all supported text input fields; disabled by default |
| 設定を開く | Open settings |
| タブ名もマスクする | Mask the page title; enabled by default |
| ヒットしたリンクを無効化する | Disable matching links; disabled by default |
| エクスポート / インポート | Export / import settings as JSON |

Do not display settings or the popup while streaming: they can show the exact strings you registered. Exported settings also contain those strings in plain text. Disabling masking or removing a rule restores affected text where possible.

## Permissions and data

| Permission | Use in this implementation |
| --- | --- |
| `storage` | Save rules and preferences locally in the Chrome profile |
| `scripting` | Register initial-page hiding scripts and collect masking status from accessible frames |
| `<all_urls>` host access | Run automatic masking on eligible pages and frames, subject to Chrome's site-access controls |

The bundled extension has no analytics, remote service, or network request code. It does not use `chrome.storage.sync`. Local settings and JSON exports are **not encrypted by the extension**. Masked text may still exist in page state, source responses, memory, or form values; this is not data sanitization. See [Privacy and data handling](docs/PRIVACY.md).

## Development and tests

The extension uses plain JavaScript, HTML, CSS, Chrome Manifest V3, `MutationObserver`, and `requestAnimationFrame`. Node.js is used only for development. Playwright runs integration checks against a local fixture server; React and Vue are test fixtures, not extension runtime dependencies.

Use Node.js 22 or newer. The lockfile pins development dependencies.

```bash
npm ci
npm run test:unit
npx playwright install chromium
npm run test:e2e
```

On Linux, Playwright may also require system browser dependencies; use its documented installation instructions for your distribution. An existing compatible full Chromium binary can be selected with `CHROMIUM_PATH=/path/to/chromium npm run test:e2e`. The tests use a persistent browser context and cannot use the extension-incompatible headless shell.

The unit suite covers normalization, matching and pattern validation. The 44 integration tests cover synthetic dynamic pages, frames, supported shadow DOM cases, inputs, restoration, storage behavior, and React/Vue fixtures. Their DOM-based frame probes are regression checks; they do not prove that every rendered or captured frame is free of personal information.

All **56 unit tests passed** on Node.js 24.22.3. With Playwright and Chrome for
Testing 153 on Linux, **43 of 44 integration tests passed** in the full run. The
remaining timing test passed when rerun by itself. The screenshots above are
from earlier development.

To create an unpackable extension archive on a system with the `zip` utility:

```bash
npm run zip
```

The archive contains the extension, license, and safety documents. It does not contain dependencies or test output.

## Known limitations and status

**Experimental, version 0.1.0.** This is a working prototype with automated regression fixtures, not a complete privacy product.

- It cannot mask browser chrome, autocomplete suggestions, OS notifications, other apps, images, canvas, videos, PDFs, closed shadow roots, or CSS-generated text.
- Unregistered strings, partial streamed text, unsupported spellings, cross-block text, and unsupported frames may be missed. Pattern matches can also be false positives; phone and postal rules primarily target Japan.
- Page hiding is fail-open: timeouts, errors, disabled modes, permission changes, or startup timing can leave content visible.
- Reveal time on large pages varies with the browser, machine, and run
  conditions. For the synthetic 5,000-row table, the reported median was 214 ms
  in the full suite and 39 ms when the test ran alone. The test requires a
  median below 80 ms.
- DOM replacement can interfere with page behavior, including React hydration. Large or frequently changing pages can be expensive to scan.
- Blurring preserves field values; it does not erase them. File inputs and other non-text controls are outside the “blur all inputs” behavior.
- Rule edits from multiple extension windows are not an atomic transaction; concurrent edits can overwrite one another.
- Authenticated services, arbitrary production websites, incognito/file access, other browser families, and real streaming/capture applications have not been validated for this snapshot.

Use a dedicated browser profile without personal accounts or history, capture only the intended window, and check the resulting video yourself. Full details: [English](docs/DISCLAIMER.en.md) / [日本語](docs/DISCLAIMER.md).

## License

Original project code, documentation and synthetic fixtures are provided under the [MIT License](LICENSE). The included fixture screenshots show this project's own test page. Development dependencies retain their respective licenses; see [Third-party notices](THIRD_PARTY_NOTICES.md). No third-party media, font files or datasets are bundled with the extension.
