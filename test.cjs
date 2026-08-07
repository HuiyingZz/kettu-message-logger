// Functional test: simulates MESSAGE_UPDATE (attachment removal), MESSAGE_DELETE, ghost pings.
const fs = require("fs");
const code = fs.readFileSync("./dist/index.js", "utf8");

let savedDB = null;
let dispatchCb = null;
let getMessageCb = null;
let currentUserId = "me";
let messages = new Map(); // key channelId:id -> message

const MessageStore = {
    getMessage(channelId, id) {
        const msg = messages.get(`${channelId}:${id}`);
        // route through the preserve patch if installed
        return getMessageCb ? getMessageCb([channelId, id], () => msg) : msg;
    },
};
const FluxDispatcher = {
    dispatch(payload) { dispatchCb?.([payload]); },
};

const vendetta = {
    metro: {
        common: {
            FluxDispatcher,
            React: { createElement: () => ({}), Fragment: "Fragment", useState: () => [], useEffect: () => {}, useMemo: () => [], useReducer: () => [], useCallback: (fn) => fn, memo: (c) => c },
            ReactNative: {
                View: () => null, Text: () => null, Image: () => null, ScrollView: () => null, FlatList: () => null,
                TouchableOpacity: () => null, TextInput: () => null,
            },
            moment: { format: () => "" },
            clipboard: { setString() {} },
        },
        findByStoreName: (name) => (name === "MessageStore" ? MessageStore : name === "UserStore" ? { getCurrentUser: () => ({ id: currentUserId }) } : null),
    },
    patcher: {
        before: (m, o, cb) => { if (m === "dispatch") dispatchCb = cb; return () => {}; },
        instead: (m, o, cb) => { if (m === "getMessage") getMessageCb = cb; return () => {}; },
    },
    logger: { info: () => {}, warn: () => {}, error: (m, e) => console.error("LOGERR", m, e) },
    plugin: { storage: { saveDeletedMessages: true, saveEditedMessages: true, saveImages: true, preserveAttachments: true, cacheAllMessages: true, ignoreBots: false, ignoreSelf: false, alwaysLogDMs: true, messageLimit: 1000, maxImageSizeKB: 3000, whitelist: "", blacklist: "" } },
    storage: {
        createFileBackend: () => ({
            get: async () => savedDB || { logs: [], removedAttachments: {} },
            set: async (data) => { savedDB = JSON.parse(JSON.stringify(data)); },
        }),
        useProxy: (s) => s,
    },
    ui: {
        semanticColors: {},
        components: { Forms: {} },
        alerts: { showCustomAlert() {}, showInputAlert() {}, showConfirmationAlert() {} },
        toasts: { showToast() {} },
    },
};

global.window = { vendetta };
global.fetch = async (url) => ({
    ok: true,
    arrayBuffer: async () => new TextEncoder().encode("fakeimagebytes" + url).buffer,
});
global.btoa = (s) => Buffer.from(s, "binary").toString("base64");

const raw = new Function("vendetta", `"use strict"; return ${code}`)(vendetta);
const plugin = raw.default ?? raw;
plugin.onLoad();
const waitForPatch = () => new Promise(r => setTimeout(r, 50));

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const baseMsg = {
    id: "100", channel_id: "chan1", guild_id: "guild1",
    content: "hello world", timestamp: "2024-01-01T00:00:00.000Z",
    flags: 0, type: 0,
    author: { id: "user1", username: "Alice", global_name: "Alice", avatar: "abc", bot: false },
    attachments: [
        { id: "att1", url: "https://cdn.discordapp.com/attachments/1/1/img1.png", proxy_url: "https://media.discordapp.net/attachments/1/1/img1.png", filename: "img1.png", width: 100, height: 100, size: 1234, content_type: "image/png" },
        { id: "att2", url: "https://cdn.discordapp.com/attachments/1/1/doc.pdf", proxy_url: "https://media.discordapp.net/attachments/1/1/doc.pdf", filename: "doc.pdf", size: 999, content_type: "application/pdf" },
    ],
    mentions: [],
};

(async () => {
    await waitForPatch();
    // 1. MESSAGE_CREATE caches the message
    messages.set("chan1:100", { ...baseMsg });
    FluxDispatcher.dispatch({ type: "MESSAGE_CREATE", message: { ...baseMsg } });

    // 2. MESSAGE_UPDATE removes the image attachment (edited away)
    // NOTE: before the dispatch, the store still holds the OLD message
    FluxDispatcher.dispatch({ type: "MESSAGE_UPDATE", message: { id: "100", channel_id: "chan1", content: "hello world", attachments: [baseMsg.attachments[1]] } });
    messages.set("chan1:100", { ...baseMsg, attachments: [baseMsg.attachments[1]] });

    await sleep(50);
    console.log("--- after attachment removal ---");
    console.log("savedDB keys:", Object.keys(savedDB || {}));
    console.log("removedAttachments:", JSON.stringify(savedDB?.removedAttachments));
    console.log("removedAttachments has att1:", savedDB?.removedAttachments?.["100"]?.some(a => a.id === "att1"));
    console.log("getMessage merges preserved attachment:", MessageStore.getMessage("chan1", "100").attachments.some(a => a.id === "att1"));

    // 3. MESSAGE_UPDATE edits content
    FluxDispatcher.dispatch({ type: "MESSAGE_UPDATE", message: { id: "100", channel_id: "chan1", content: "edited text" } });
    messages.set("chan1:100", { ...baseMsg, content: "edited text" });
    await sleep(50);
    console.log("--- after content edit ---");
    console.log("edited log saved:", savedDB?.logs?.some(l => l.status === "edited" && l.newContent === "edited text" && l.previousContent === "hello world"));

    // 4. MESSAGE_DELETE with a ghost ping
    const pinged = { ...baseMsg, id: "200", content: "@everyone look", mentions: [{ id: currentUserId }], mention_everyone: false };
    messages.set("chan1:200", { ...pinged });
    FluxDispatcher.dispatch({ type: "MESSAGE_CREATE", message: { ...pinged } });
    messages.delete("chan1:200");
    const delPayload = { type: "MESSAGE_DELETE", channelId: "chan1", id: "200" };
    FluxDispatcher.dispatch(delPayload);
    console.log("delete rewritten to automod:", delPayload.type === "MESSAGE_EDIT_FAILED_AUTOMOD" && delPayload.messageData?.message?.messageId === "200" && /deleted/.test(delPayload.errorResponseBody?.message));
    await sleep(200);
    console.log("--- after delete with ping ---");
    const gp = savedDB?.logs?.find(l => l.id === "200");
    console.log("ghost ping logged:", gp?.status === "ghostPing" && gp?.mentionedMe === true);
    console.log("image base64 cached:", Boolean(gp?.attachments?.some(a => a.id === "att1" && a.base64)));

    // 4a. attachments without a url must NOT be persisted (they'd crash the renderer)
    const brokenMsg = {
        id: "250", channel_id: "chan1", guild_id: "guild1",
        content: "text with weird attachment", timestamp: "2024-01-01T00:00:00.000Z",
        flags: 0, type: 0,
        author: { id: "user1", username: "Alice", avatar: "abc", bot: false },
        attachments: [
            { id: "attX", url: undefined, proxy_url: undefined, filename: "broken.png", content_type: "image/png" },
        ],
        mentions: [],
    };
    messages.set("chan1:250", { ...brokenMsg });
    FluxDispatcher.dispatch({ type: "MESSAGE_CREATE", message: { ...brokenMsg } });
    FluxDispatcher.dispatch({ type: "MESSAGE_UPDATE", message: { id: "250", channel_id: "chan1", content: "text with weird attachment", attachments: [] } });
    await sleep(50);
    const brokenPreserved = savedDB?.removedAttachments?.["250"] || [];
    console.log("url-less attachment filtered out:", brokenPreserved.length === 0);

    // 4b. legacy rows loaded from disk must be sanitized by the load-time migration:
    //   - rows with proxyUrl (or proxy_url) but no url get url filled in → still merged & renderable
    //   - completely url-less rows are dropped and never merged (this was the crash)
    savedDB = savedDB || { logs: [], removedAttachments: {} };
    savedDB.removedAttachments = savedDB.removedAttachments || {};
    savedDB.removedAttachments["999"] = [{ id: "legacyBad", url: undefined, proxyUrl: undefined, proxy_url: undefined, filename: "x.png" }];
    savedDB.removedAttachments["998"] = [{ id: "legacyProxy", url: undefined, proxyUrl: "https://media.discordapp.net/attachments/1/1/legacy.png", filename: "legacy.png", width: 100, height: 100, contentType: "image/png" }];
    savedDB.removedAttachments["997"] = [{ id: "legacySnake", url: undefined, proxy_url: "https://media.discordapp.net/attachments/1/1/snake.png", filename: "snake.png", contentType: "image/png" }];
    messages.set("chan1:999", { id: "999", channel_id: "chan1", guild_id: "guild1", attachments: [], content: "", author: { id: "user1", username: "Alice" } });
    messages.set("chan1:998", { id: "998", channel_id: "chan1", guild_id: "guild1", attachments: [], content: "", author: { id: "user1", username: "Alice" } });
    messages.set("chan1:997", { id: "997", channel_id: "chan1", guild_id: "guild1", attachments: [], content: "", author: { id: "user1", username: "Alice" } });

    // fresh plugin session so the legacy log file is actually read & sanitized on load
    plugin.onUnload();
    const raw2 = new Function("vendetta", `"use strict"; return ${code}`)(vendetta);
    const plugin2 = raw2.default ?? raw2;
    plugin2.onLoad();
    await sleep(50);

    const get999b = MessageStore.getMessage("chan1", "999");
    const get998b = MessageStore.getMessage("chan1", "998");
    const get997b = MessageStore.getMessage("chan1", "997");
    const m998 = (get998b?.attachments || []).find(a => a.id === "legacyProxy");
    const m997 = (get997b?.attachments || []).find(a => a.id === "legacySnake");
    console.log("legacy completely-url-less row dropped:", (get999b?.attachments?.length || 0) === 0);
    console.log("legacy proxyUrl-only row merged with url filled:", Boolean(m998?.url) && m998.url === "https://media.discordapp.net/attachments/1/1/legacy.png");
    console.log("merged row has snake_case proxy_url/content_type:", m998?.proxy_url === "https://media.discordapp.net/attachments/1/1/legacy.png" && m998?.content_type === "image/png");
    console.log("legacy proxy_url-only row merged:", Boolean(m997?.url) && m997.url === "https://media.discordapp.net/attachments/1/1/snake.png");
    const again998 = MessageStore.getMessage("chan1", "998");
    console.log("no duplicate merge on repeated getMessage:", (again998?.attachments || []).filter(a => a.id === "legacyProxy").length === 1);
    plugin2.onUnload();

    // 4c. ignore-self must skip own edits
    vendetta.plugin.storage.ignoreSelf = true;
    const mine = { ...baseMsg, id: "150", content: "my message", author: { id: currentUserId, username: "Me", avatar: "x", bot: false } };
    messages.set("chan1:150", { ...mine });
    FluxDispatcher.dispatch({ type: "MESSAGE_CREATE", message: { ...mine } });
    const minePayload = { type: "MESSAGE_UPDATE", message: { id: "150", channel_id: "chan1", content: "my edited message" } };
    FluxDispatcher.dispatch(minePayload);
    await sleep(50);
    console.log("ignore-self skips own edit:", !savedDB?.logs?.some(l => l.id === "150"));
    vendetta.plugin.storage.ignoreSelf = false;

    // 5. plain delete
    const plain = { ...baseMsg, id: "300", content: "bye" };
    messages.set("chan1:300", { ...plain });
    FluxDispatcher.dispatch({ type: "MESSAGE_CREATE", message: { ...plain } });
    messages.delete("chan1:300");
    const delPayload2 = { type: "MESSAGE_DELETE", channelId: "chan1", id: "300" };
    FluxDispatcher.dispatch(delPayload2);
    console.log("plain delete also rewritten:", delPayload2.type === "MESSAGE_EDIT_FAILED_AUTOMOD");
    await sleep(50);
    console.log("--- after plain delete ---");
    console.log("deleted logged:", savedDB?.logs?.some(l => l.id === "300" && l.status === "deleted"));
    console.log("total logs:", savedDB?.logs?.length);

    // 6. independent toggles: deletes and edits are separately controllable
    // 6a. edits off, deletes on
    vendetta.plugin.storage.saveEditedMessages = false;
    const edOff = { ...baseMsg, id: "400", content: "before" };
    messages.set("chan1:400", { ...edOff });
    FluxDispatcher.dispatch({ type: "MESSAGE_CREATE", message: { ...edOff } });
    FluxDispatcher.dispatch({ type: "MESSAGE_UPDATE", message: { id: "400", channel_id: "chan1", content: "after" } });
    await sleep(50);
    console.log("edits off → edit not logged:", !savedDB?.logs?.some(l => l.id === "400"));
    vendetta.plugin.storage.saveEditedMessages = true;

    // 6b. deletes off (no ping) → not logged, but keep-in-chat rewrite still applies
    vendetta.plugin.storage.saveDeletedMessages = false;
    const delOff = { ...baseMsg, id: "500", content: "bye bye" };
    messages.set("chan1:500", { ...delOff });
    FluxDispatcher.dispatch({ type: "MESSAGE_CREATE", message: { ...delOff } });
    messages.delete("chan1:500");
    const delPayload3 = { type: "MESSAGE_DELETE", channelId: "chan1", id: "500" };
    FluxDispatcher.dispatch(delPayload3);
    await sleep(50);
    console.log("deletes off → delete not logged:", !savedDB?.logs?.some(l => l.id === "500"));
    console.log("deletes off → keep-in-chat rewrite still applied:", delPayload3.type === "MESSAGE_EDIT_FAILED_AUTOMOD");

    // 6c. ghost pings on + deletes off → ghost ping still logged
    vendetta.plugin.storage.saveGhostPings = true;
    const gpOff = { ...baseMsg, id: "600", content: "you were pinged", mentions: [{ id: currentUserId }] };
    messages.set("chan1:600", { ...gpOff });
    FluxDispatcher.dispatch({ type: "MESSAGE_CREATE", message: { ...gpOff } });
    messages.delete("chan1:600");
    FluxDispatcher.dispatch({ type: "MESSAGE_DELETE", channelId: "chan1", id: "600" });
    await sleep(50);
    console.log("ghost pings on + deletes off → ghost ping logged:", savedDB?.logs?.some(l => l.id === "600" && l.status === "ghostPing"));
    vendetta.plugin.storage.saveDeletedMessages = true;
    vendetta.plugin.storage.saveGhostPings = false;

    // 6d. ghost pings off + deletes off → the delete is not logged at all
    vendetta.plugin.storage.saveDeletedMessages = false;
    const gpOff2 = { ...baseMsg, id: "650", content: "pinged but ignored", mentions: [{ id: currentUserId }] };
    messages.set("chan1:650", { ...gpOff2 });
    FluxDispatcher.dispatch({ type: "MESSAGE_CREATE", message: { ...gpOff2 } });
    messages.delete("chan1:650");
    FluxDispatcher.dispatch({ type: "MESSAGE_DELETE", channelId: "chan1", id: "650" });
    await sleep(50);
    console.log("ghost pings off + deletes off → nothing logged:", !savedDB?.logs?.some(l => l.id === "650"));

    // 6e. ghost pings off + deletes on → the ghost-ping message is NOT
    // logged (it only follows saveGhostPings), a plain delete still is
    vendetta.plugin.storage.saveDeletedMessages = true;
    const gpOff3 = { ...baseMsg, id: "660", content: "pinged but ghost logging off", mentions: [{ id: currentUserId }] };
    messages.set("chan1:660", { ...gpOff3 });
    FluxDispatcher.dispatch({ type: "MESSAGE_CREATE", message: { ...gpOff3 } });
    messages.delete("chan1:660");
    FluxDispatcher.dispatch({ type: "MESSAGE_DELETE", channelId: "chan1", id: "660" });
    await sleep(50);
    console.log("ghost pings off + deletes on → ghost ping not logged:", !savedDB?.logs?.some(l => l.id === "660"));
    const plainStill = { ...baseMsg, id: "670", content: "plain delete", mentions: [] };
    messages.set("chan1:670", { ...plainStill });
    FluxDispatcher.dispatch({ type: "MESSAGE_CREATE", message: { ...plainStill } });
    messages.delete("chan1:670");
    FluxDispatcher.dispatch({ type: "MESSAGE_DELETE", channelId: "chan1", id: "670" });
    await sleep(50);
    console.log("ghost pings off + deletes on → plain delete still logged:", savedDB?.logs?.some(l => l.id === "670" && l.status === "deleted"));
    vendetta.plugin.storage.saveGhostPings = true;

    plugin.onUnload();

    // 7. time-based message limit: prunes rows older than N days (by loggedAt),
    // 0 = unlimited
    savedDB = savedDB || { logs: [], removedAttachments: {} };
    const oldDate = new Date(Date.now() - 100 * 24 * 60 * 60 * 1000).toISOString();
    savedDB.logs.push(
        { id: "old1", channelId: "chan1", authorId: "user1", authorName: "Alice", content: "ancient", timestamp: oldDate, loggedAt: oldDate, status: "deleted", attachments: [] },
        { id: "fresh1", channelId: "chan1", authorId: "user1", authorName: "Alice", content: "recent", timestamp: new Date().toISOString(), loggedAt: new Date().toISOString(), status: "deleted", attachments: [] },
    );
    vendetta.plugin.storage.messageTimeLimit = 30;
    const raw3 = new Function("vendetta", `"use strict"; return ${code}`)(vendetta);
    const plugin3 = raw3.default ?? raw3;
    plugin3.onLoad();
    await sleep(50);
    console.log("time limit prunes old logs on load:", !savedDB?.logs?.some(l => l.id === "old1") && savedDB?.logs?.some(l => l.id === "fresh1"));

    // 7a. 0 = unlimited: nothing is pruned by time
    vendetta.plugin.storage.messageTimeLimit = 0;
    savedDB.logs.push({ id: "old2", channelId: "chan1", authorId: "user1", authorName: "Alice", content: "ancient2", timestamp: oldDate, loggedAt: oldDate, status: "deleted", attachments: [] });
    plugin3.onUnload();
    const raw4 = new Function("vendetta", `"use strict"; return ${code}`)(vendetta);
    const plugin4 = raw4.default ?? raw4;
    plugin4.onLoad();
    await sleep(50);
    console.log("time limit 0 keeps everything:", savedDB?.logs?.some(l => l.id === "old2"));
    plugin4.onUnload();
    console.log("ALL FUNCTIONAL TESTS DONE");
})().catch(e => { console.error("TEST FAILED", e); process.exit(1); });
