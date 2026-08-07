import { logger, metro, patcher } from "@vendetta";
import { FluxDispatcher } from "@vendetta/metro/common";

import { settings } from "./settingsStore";
import SettingsComponent from "./settings";
import {
    addLog,
    addRemovedAttachments,
    cacheMessage,
    getCachedMessage,
    getRemovedAttachments,
    initDB,
    isDBReady,
    persist,
} from "./store";
import { LogEntry, SavedAttachment } from "./types";
import {
    cleanupAuthor,
    dedupeById,
    downloadImageToDataURI,
    getCurrentUserId,
    isGhostPing,
    isImageAttachment,
    shouldCache,
    shouldIgnore,
    toRenderableAttachment,
    toSavedAttachment,
} from "./utils";

let MessageStore: any;
const unpatches: (() => void)[] = [];
let disposed = false;

// Message IDs already turned into an AutoMod-style deleted message in chat,
// so repeated MESSAGE_DELETE events for the same message are ignored.
const keptDeletedIds = new Set<string>();

// Image downloads are throttled so a bulk delete doesn't nuke the network
let activeDownloads = 0;
const downloadQueue: (() => void)[] = [];

function enqueueImageDownload(url: string, maxKB: number): Promise<string | undefined> {
    return new Promise(resolve => {
        const run = () => {
            activeDownloads++;
            downloadImageToDataURI(url, maxKB)
                .then(v => { activeDownloads--; resolve(v); })
                .catch(() => { activeDownloads--; resolve(undefined); })
                .finally(pumpDownloadQueue);
        };
        downloadQueue.push(run);
        pumpDownloadQueue();
    });
}

function pumpDownloadQueue() {
    while (activeDownloads < 3 && downloadQueue.length) downloadQueue.shift()!();
}

function getMessageStore(): any {
    return MessageStore ??= metro.findByStoreName("MessageStore");
}

function onMessageCreate(payload: any) {
    const msg = payload.message;
    if (!msg?.id || !msg.channel_id) return;
    if (shouldCache(msg)) cacheMessage(msg);
}

function onMessageUpdate(payload: any) {
    if (!isDBReady()) return;
    const newMsg = payload.message;
    if (!newMsg?.id || !newMsg.channel_id) return;

    const oldMsg = getMessageStore()?.getMessage?.(newMsg.channel_id, newMsg.id)
        ?? getCachedMessage(newMsg.channel_id, newMsg.id);
    if (!oldMsg) return;

    // Respect ignore-self / ignore-bots / blacklist / whitelist for edits too.
    if (shouldIgnore(oldMsg)) return;

    // --- attachment preservation: attachments removed via edit stay visible ---
    if (settings.preserveAttachments && Array.isArray(newMsg.attachments) && oldMsg.attachments?.length) {
        const removed = oldMsg.attachments.filter(
            (a: any) => !newMsg.attachments.some((n: any) => n?.id === a?.id)
        );
        if (removed.length) {
            // Skip attachments without any URL — they can't be rendered anyway
            // and would crash Discord's attachment renderer.
            addRemovedAttachments(newMsg.id, removed.filter((a: any) => a?.url || a?.proxy_url).map(toSavedAttachment));
            logger.info(`Preserved ${removed.length} attachment(s) removed from message ${newMsg.id}`);
        }
    }

    // --- edited content logging ---
    const newContent = newMsg.content;
    if (settings.saveEditedMessages && typeof newContent === "string" && newContent !== (oldMsg.content ?? "")) {
        const author = cleanupAuthor(oldMsg.author ?? newMsg.author);
        const attachments = dedupeById([
            ...(oldMsg.attachments || []).map(toSavedAttachment),
            ...getRemovedAttachments(newMsg.id),
        ]);
        const entry: LogEntry = {
            id: newMsg.id,
            channelId: newMsg.channel_id,
            guildId: oldMsg.guild_id ?? newMsg.guild_id,
            authorId: author.id,
            authorName: author.name,
            authorAvatar: author.avatar,
            bot: author.bot,
            content: oldMsg.content ?? "",
            previousContent: oldMsg.content ?? "",
            newContent,
            timestamp: oldMsg.timestamp ?? new Date().toISOString(),
            loggedAt: new Date().toISOString(),
            status: "edited",
            attachments,
            type: oldMsg.type ?? newMsg.type,
        };
        addLog(entry);
    }

    // keep cache up to date
    cacheMessage({ ...oldMsg, ...newMsg });
}

function onMessageDelete(payload: any) {
    if (!isDBReady()) return;
    const { channelId, id } = payload;
    const msg = getMessageStore()?.getMessage?.(channelId, id) ?? getCachedMessage(channelId, id);
    if (!msg) return;
    if (shouldIgnore(msg)) return;

    const myId = getCurrentUserId();
    const ghost = isGhostPing(msg, myId);

    // Log the deletion. Deleted, edited and ghost-ping logging are three
    // fully independent toggles — a ghost ping is a deleted message that
    // mentioned you, so it follows saveGhostPings, not saveDeletedMessages.
    if (ghost ? settings.saveGhostPings : settings.saveDeletedMessages) {
        const author = cleanupAuthor(msg.author);
        const attachments = dedupeById([
            ...(msg.attachments || []).map(toSavedAttachment),
            ...getRemovedAttachments(id),
        ]);
        const entry: LogEntry = {
            id,
            channelId,
            guildId: msg.guild_id,
            authorId: author.id,
            authorName: author.name,
            authorAvatar: author.avatar,
            bot: author.bot,
            content: msg.content ?? "",
            timestamp: msg.timestamp ?? new Date().toISOString(),
            loggedAt: new Date().toISOString(),
            status: ghost ? "ghostPing" : "deleted",
            attachments,
            mentionEveryone: msg.mention_everyone,
            mentionedMe: ghost,
            type: msg.type,
        };
        addLog(entry);

        // async: download images so they survive CDN removal
        if (settings.saveImages) {
            for (const a of attachments) {
                if (!isImageAttachment(a) || a.base64) continue;
                enqueueImageDownload(a.proxyUrl || a.url, settings.maxImageSizeKB).then(b64 => {
                    if (b64) {
                        a.base64 = b64;
                        persist();
                    }
                });
            }
        }
    }

    // Keep the message visible in chat: rewrite the DELETE event into an
    // AutoMod-intercepted-edit event (same trick as NoDelete). Discord's own
    // renderer then shows the message greyed out with a "deleted" notice
    // instead of removing it from the channel. Independent of the logging
    // toggle — it only controls what stays on screen.
    if (settings.keepMessagesInChat && !keptDeletedIds.has(id)) {
        keptDeletedIds.add(id);
        const now = new Date();
        const time = String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
        payload.type = "MESSAGE_EDIT_FAILED_AUTOMOD";
        payload.messageData = {
            type: 1,
            message: { channelId, messageId: id },
        };
        payload.errorResponseBody = {
            code: 200000,
            message: `This message was deleted (${time})`,
        };
    }
}

function onMessageDeleteBulk(payload: any) {
    if (!isDBReady()) return;
    const { channelId, ids } = payload;
    if (!Array.isArray(ids)) return;
    for (const id of ids) onMessageDelete({ channelId, id });
}

function onDispatch(args: any[]) {
    const payload = args[0];
    if (!payload?.type) return;
    try {
        switch (payload.type) {
            case "MESSAGE_CREATE":
                onMessageCreate(payload);
                break;
            case "MESSAGE_UPDATE":
                onMessageUpdate(payload);
                break;
            case "MESSAGE_DELETE":
                onMessageDelete(payload);
                break;
            case "MESSAGE_DELETE_BULK":
                onMessageDeleteBulk(payload);
                break;
        }
    } catch (e) {
        logger.error(`Error handling ${payload.type}`, e);
    }
}

/**
 * The heart of attachment preservation: any component asking the MessageStore
 * for a message gets its removed attachments merged back in, so Discord's own
 * attachment renderer shows them again. The message object itself is mutated
 * (class instance kept intact), so no prototypes or references are broken.
 */
function setupPreservePatch() {
    const MS = getMessageStore();
    if (!MS?.getMessage) {
        logger.warn("MessageStore unavailable — attachment preservation disabled");
        return;
    }

    // Converted DB entries, cached per message id so repeated getMessage calls
    // hand Discord's renderer the same object references (no duplicates).
    const mergedCache = new Map<string, SavedAttachment[]>();

    unpatches.push(patcher.instead("getMessage", MS, (args: any[], orig: Function) => {
        const ret = orig(...args);
        if (!ret?.id) return ret;
        try {
            const removed = getRemovedAttachments(ret.id);
            if (!removed.length) return ret;

            // Only merge attachments that are safe for Discord's renderer: every
            // entry gets a non-empty string `url` (falling back to proxy_url) plus
            // snake_case `proxy_url` / `content_type`. transformMessageAttachments
            // does attachment.url.endsWith(...) and crashes on undefined — legacy
            // DB rows saved before the url fallback had url === undefined while
            // proxyUrl was set, which crashed the whole chat render.
            let usable = mergedCache.get(ret.id);
            if (!usable || usable.length !== removed.length || removed.some((r, i) => r?.id !== usable[i]?.id)) {
                usable = [];
                for (const r of removed) {
                    const conv = toRenderableAttachment(r);
                    if (conv?.id && conv.url) usable.push(conv);
                }
                mergedCache.set(ret.id, usable);
            }
            if (!usable.length) return ret;

            const cur = ret.attachments;
            const curIds = new Set(Array.isArray(cur) ? cur.map((c: any) => c?.id).filter(Boolean) : []);
            const toAdd = usable.filter(r => !curIds.has(r.id));
            if (!toAdd.length) return ret;
            ret.attachments = [...(Array.isArray(cur) ? cur : []), ...toAdd];
        } catch (e) {
            logger.error("preserve patch error", e);
        }
        return ret;
    }));
}

export default {
    settings: SettingsComponent,
    onLoad() {
        try {
            setupPreservePatch();

            // Install the dispatcher listener only once the log DB is ready,
            // so no early delete/edit event gets dropped.
            initDB().finally(() => {
                if (disposed) return;
                unpatches.push(patcher.before("dispatch", FluxDispatcher, onDispatch));
                logger.info("Kettu Message Logger loaded");
            });
        } catch (e) {
            logger.error("Failed to load Kettu Message Logger", e);
        }
    },
    onUnload() {
        disposed = true;
        for (const unpatch of unpatches) {
            try { unpatch(); } catch { /* noop */ }
        }
        unpatches.length = 0;
        logger.info("Kettu Message Logger unloaded");
    },
};
