# Privacy and data handling

Stream Mask is an experimental local masking tool. It is not an anonymizer, encrypted vault, or defense against an actively malicious page.

## Data processed

The content scripts inspect accessible page text, selected attributes, document titles and supported editable fields to find matches. Rules may contain names, addresses and other personal information supplied by you. Page originals are kept in extension memory where needed to restore changes; input values are left intact.

Settings, registered strings and site exclusions are saved under the `settings` key in `chrome.storage.local`. The extension does not use `chrome.storage.sync`. The popup reads the active tab's hostname and masking status; internal extension messages carry counts and status, not a browsing-history upload.

The extension does not encrypt local settings. Anyone with access to the browser profile, relevant debugging access or exported settings may be able to read them. Treat the profile and exports as sensitive. Removing a rule removes it from the current saved settings but does not erase copies in earlier exports, backups or page data. Uninstalling the extension removes its Chrome local storage; it does not delete separately exported files or profile backups.

## Export and import

Export creates a local `stream-mask-settings.json` download containing the registered strings in plain text. It does not send the file to a service. Import reads a user-selected JSON file and asks before replacing settings. Do not commit exports, attach them to public issues, or show the settings page/popup in a stream.

## Network behavior

There are no remote scripts, analytics, telemetry endpoints, `fetch`, XMLHttpRequest, WebSocket or beacon calls in the bundled extension source. The `attachShadow` hook runs in the page's main world to signal new shadow roots; it does not receive the rule list or make network calls. Other extension scripts use Chrome's isolated world.

This describes the extension code, not the surrounding browser or visited websites. Normal page requests still occur; masking does not stop a website from receiving or retaining its own data. Installing development packages or Playwright browsers separately downloads third-party software. The automated fixture suite serves local synthetic data.

## Broad access and its limits

The manifest requests `storage`, `scripting`, and `<all_urls>` host access for automatic page masking. These are broad permissions, and Chrome's site-access settings may restrict them. The extension does not request `cookies`, `history`, `downloads`, `webRequest`, or `nativeMessaging` permissions. It uses a normal download link for settings export.

Browser restrictions still apply: browser UI, privileged pages, inaccessible frames and closed shadow DOM are outside its coverage. Broad host permission does not imply complete masking. See the [full disclaimer](DISCLAIMER.en.md).

## References

- [Chrome storage API](https://developer.chrome.com/docs/extensions/reference/api/storage)
- [Chrome scripting API](https://developer.chrome.com/docs/extensions/reference/api/scripting)
- [Chrome content scripts and isolated worlds](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts)

These documents describe platform behavior. The implementation-specific statements above are based on the bundled source, not on a security certification.
