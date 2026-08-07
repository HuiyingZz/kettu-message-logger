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
            React: { createElement: () => ({}), Fragment: "Fragment", useState: () => [], useEffect: () => {}, useMemo: () => [], useReducer: () => [] },
            ReactNative: {
                View: () => null, Text: () => null, Image: () => null, ScrollView: () => null,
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
    plugin: { storage: { saveMessages: true, saveImages: true, preserveAttachments: true, cacheAllMessages: true, ignoreBots: false, ignoreSelf: false, alwaysLogDMs: true, messageLimit: 1000, maxImageSizeKB: 3000, whitelist: "", blacklist: "" } },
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

    // 4a. attachments without a url must NOT be merged back (Discord renderer crashes on undefined url)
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
    // legacy data with a url-less attachment must not be merged by the patch
    savedDB = { logs: [], removedAttachments: { "999": [{ id: "legacyBad", url: undefined, proxyUrl: undefined, filename: "x.png" }] } };
    messages.set("chan1:999", { id: "999", channel_id: "chan1", guild_id: "guild1", attachments: [], content: "", author: { id: "user1", username: "Alice" } });
    const get999 = MessageStore.getMessage("chan1", "999");
    console.log("legacy bad attachment not merged:", (get999?.attachments?.length || 0) === 0);

    // 4b. ignore-self must skip own edits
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

    plugin.onUnload();
    console.log("ALL FUNCTIONAL TESTS DONE");
})().catch(e => { console.error("TEST FAILED", e); process.exit(1); });
