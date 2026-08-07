# ⚠ Be Warned! Vibe Coded Project!

# Kettu Message Logger

A feature-packed deleted/edited message logger for [Kettu](https://github.com/C0C0B01/Kettu), with **attachment preservation** — images removed from a message via editing stay visible instead of vanishing after "deleted(edited)".

## Features

- **Log deleted & edited messages** — persisted to a JSON file on disk, survives app restarts.
- **Preserve removed attachments** *(the big one)* — when someone edits a message and removes an image/video, the attachment is recorded and merged back into the message. It keeps showing in chat instead of disappearing as a plain "(edited)" message.
- **Save deleted attachments** — optionally download attachments as base64 when a message is deleted, so they survive Discord CDN removal. Viewable in the logs modal.
- **Ghost ping tracking** — detects messages that pinged you (or @everyone) and were deleted. Dedicated filter tab.
- **Logs viewer** — searchable modal (by content, author name, user/channel/guild/message ID), filter tabs (All / Deleted / Edited / Ghost Pings), attachment thumbnails, copy buttons.
- **Blacklist / whitelist** — by user, channel or server ID. Whitelist overrides blacklist.
- **Message limit** — cap how many logs are kept (0 = unlimited).
- **Export / import logs** — copy logs as JSON, restore them later.
- **Filter options** — ignore bots, ignore yourself, always log DMs, cache messages from all servers.

## Installation

You need to host the `dist/` folder somewhere static (GitHub Pages, a small VPS, any file host that serves files over HTTPS). Then:

1. Open **Settings → Plugins** in Kettu.
2. Tap **+** and enter the URL to your hosted `dist/` directory, e.g. `https://youruser.github.io/repo/kettu-message-logger/`
3. Enable the plugin.

Kettu fetches `manifest.json` + `index.js` from that URL (standard Vendetta/polymanifest format).

## Building from source

```sh
bun i      # or npm i
bun run build   # or npm run build
```

Output goes to `dist/` (`index.js` + `manifest.json`). The build script automatically computes and writes the manifest `hash`.

`node test.cjs` runs a headless functional test of the bundle (simulates MESSAGE_CREATE / MESSAGE_UPDATE / MESSAGE_DELETE flows).

## How attachment preservation works

Discord keeps the CDN URL of an attachment alive as long as the *message* exists, even if the attachment was removed from it via an edit. The plugin:

1. Listens to `MESSAGE_UPDATE` before the stores process it, compares old vs new `attachments` and records anything removed.
2. Patches `MessageStore.getMessage` to merge those attachments back into the message object when components request it — Discord's own attachment renderer then draws them again, grid layout, lightbox and all.

If the whole message later gets deleted, CDN links die, so enable **Save deleted images** to keep a base64 copy in the logs.

## Notes / limitations

- "Cache messages from all servers" only covers channels Discord actually delivers events for (your current channel + subscribed channels). It cannot retroactively fetch arbitrary channels like the desktop Vencord plugin can.
- Logs are stored in one JSON file in Kettu's documents directory (`kettu-message-logger.json`). Base64-cached images count towards your message limit, keep `maxImageSizeKB` reasonable.
- Attachment preservation depends on `MessageStore.getMessage` — if Discord heavily refactors the store internals in a future version, the patch may need updating.
