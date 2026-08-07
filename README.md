# Kettu Message Logger

A feature-packed deleted & edited message logger for [Kettu](https://github.com/C0C0B01/Kettu) — with **attachment preservation**: images removed from a message via editing stay visible in chat instead of vanishing behind a bare "(edited)".

## Features

**Message logging**
- Logs deleted, edited and ghost-pinged messages to a JSON file on disk — survives app restarts. **Save deleted messages**, **Save edited messages** and **Save ghost pings** are independent toggles.
- Ghost ping detection: catches messages that pinged you (or `@everyone`) and were deleted. Dedicated filter tab.
- Keeps deleted messages visible in chat, greyed out and marked as deleted, until you restart the app (same trick as NoDelete).
- Searchable logs modal — by content, author name, user/channel/guild/message ID — with filter tabs (All / Deleted / Edited / Ghost Pings), attachment thumbnails and copy buttons.
- Export / import logs as JSONL.

**Attachment preservation** *(the big one)*
- When someone edits a message and removes an image/video, the attachment is recorded and merged back into the message via a `MessageStore.getMessage` patch. Discord's own attachment renderer then draws it again — grid layout, lightbox and all.
- Optionally downloads deleted attachments as base64 so they survive Discord CDN removal; viewable from the logs modal.

**Filtering & data**
- Blacklist / whitelist by user, channel or server ID (whitelist overrides blacklist).
- Ignore bots, ignore yourself, log all DMs, log all servers.
- Message limit (0 = unlimited) and message time limit in days (0 = unlimited), plus max cached image size, so base64 blobs don't balloon the log file.

## Upstreams & licensing

This plugin borrows ideas and techniques from three other projects. None of them impose obligations on this codebase, but here is the exact picture:

| Project | Role | License | Impact on us |
|---|---|---|---|
| [Kettu](https://github.com/C0C0B01/Kettu) | Host client | BSD-3-Clause | None. BSD is permissive; the plugin is an independent add-on, not a derivative of Kettu's code. |
| [vc-message-logger-enhanced](https://github.com/Syncxv/vc-message-logger-enhanced) (Vencord) | Functional inspiration for message logging | GPL-3.0 | None — **independent implementation**. The feature set mirrors vcml, but the code is written from scratch against the Vendetta/Kettu API (`@vendetta/metro`, `createFileBackend`, …) with a different architecture (file-backed store vs IndexedDB, Flux dispatcher patch vs `LoggedMessageManager`, own UI). No GPL source was copied, so the GPL's copyleft does not attach. |
| [NoDelete](https://meqativ.github.io/dumsane/NoDelete/) ([source](https://github.com/meqativ/dumsane/tree/master/plugins/NoDelete)) | Implementation inspiration: rewriting `MESSAGE_DELETE` into `MESSAGE_EDIT_FAILED_AUTOMOD` so deleted messages stay visible | Unlicense (public domain) | None — public domain, usable for any purpose. |

**This project is released under [GPL-3.0](LICENSE).** Even though the code is an independent implementation, releasing under the same license as the projects it takes its functional design from is the safest, most community-friendly choice — it keeps every use case unambiguously compliant and gives credit where the design credit is due.

If you plan to fork or vendor this plugin, note the two things that *are* carried over from upstream: the delete→automod event rewrite (public domain, NoDelete) and the overall message-logging feature design (GPL-3.0, vcml). Both are compatible with GPL-3.0.

## Installation

The built plugin lives in `dist/` (`index.js` + `manifest.json`), also mirrored at the repo root for direct GitHub Pages hosting. Point Kettu at the hosted directory:

1. Open **Settings → Plugins** in Kettu.
2. Tap **+** and enter the URL to the hosted directory, e.g. `https://youruser.github.io/kettu-message-logger/`.
3. Enable the plugin.

Kettu fetches `manifest.json` + `index.js` from that URL (standard Vendetta/polymanifest format). The manifest hash is computed automatically at build time.

## Building & testing

```sh
npm i
npm run build     # -> dist/index.js + dist/manifest.json (hash auto-updated)
node test.cjs     # headless functional test of the bundle
```

`test.cjs` simulates `MESSAGE_CREATE` / `MESSAGE_UPDATE` / `MESSAGE_DELETE` flows in a mocked Vendetta environment and asserts the preserved-attachment merge, ghost ping logging, ignore filters and the load-time migration of legacy log rows.

## How attachment preservation works

Discord keeps the CDN URL of an attachment alive as long as the *message* exists, even if the attachment was removed from it via an edit. The plugin:

1. Listens to `MESSAGE_UPDATE` before the stores process it, compares old vs new `attachments`, and records anything removed.
2. Patches `MessageStore.getMessage` to merge those attachments back into the message when components request it — Discord's own attachment renderer then draws them again, grid layout, lightbox and all.

If the whole message is later deleted, CDN links die, so enable **Save deleted images** to keep a base64 copy in the logs.

## Notes / limitations

- "Log all servers" only covers channels Discord actually delivers events for (your current channel + subscribed channels). It cannot retroactively fetch arbitrary channels like the desktop Vencord plugin can.
- Logs are stored in one JSON file in Kettu's documents directory (`kettu-message-logger.json`). Base64-cached images count towards your message limit — keep `maxImageSizeKB` reasonable.
- Attachment preservation depends on `MessageStore.getMessage` — if Discord heavily refactors the store internals in a future version, the patch may need updating.
- Rows written by plugin versions before the URL fallback fix are repaired automatically on load (url filled from `proxy_url`, unusable rows dropped).

## Credits

- Functional design: [vc-message-logger-enhanced](https://github.com/Syncxv/vc-message-logger-enhanced) (Vencord)
- Delete→automod visibility trick: [NoDelete](https://github.com/meqativ/dumsane/tree/master/plugins/NoDelete) by meqativ
- Built for [Kettu](https://github.com/C0C0B01/Kettu), using the Vendetta plugin API
