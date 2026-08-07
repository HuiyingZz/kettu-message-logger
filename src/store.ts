import { logger } from "@vendetta";
import { createFileBackend } from "@vendetta/storage";

import { settings } from "./settingsStore";
import { toRenderableAttachment } from "./utils";
import { LogDB, LogEntry, SavedAttachment } from "./types";

const DB_FILE = "kettu-message-logger.json";
const backend = createFileBackend(DB_FILE, { logs: [], removedAttachments: {} } as LogDB);

let db: LogDB = { logs: [], removedAttachments: {} };
let ready = false;
let writeChain: Promise<unknown> = Promise.resolve();

// Change listeners — lets UI (e.g. the logs modal) refresh when rows are
// added/cleared instead of relying on a stale snapshot.
const listeners = new Set<() => void>();

/** Subscribe to log DB changes. Returns an unsubscribe function. */
export function subscribeLogs(fn: () => void): () => void {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
}

function notifyLogsChanged(): void {
    for (const fn of listeners) {
        try { fn(); } catch { /* noop */ }
    }
}

export function getDB(): LogDB {
    return db;
}

export function isDBReady(): boolean {
    return ready;
}

/**
 * Repair attachment rows loaded from disk. Older plugin versions persisted
 * attachments with `url: undefined` (no fallback), which crashed Discord's
 * renderer (attachment.url.endsWith) once they were merged back into a message.
 * Fill `url` from proxy_url / proxyUrl and drop rows that have no usable URL
 * or no id (they can't be rendered or deduplicated anyway).
 */
function sanitizeRemovedAttachments(data: any): Record<string, SavedAttachment[]> {
    const out: Record<string, SavedAttachment[]> = {};
    if (!data || typeof data !== "object") return out;
    for (const [messageId, list] of Object.entries(data)) {
        if (!Array.isArray(list)) continue;
        const clean: SavedAttachment[] = [];
        for (const raw of list) {
            const conv = toRenderableAttachment(raw);
            if (conv?.id && conv.url) clean.push(conv);
        }
        if (clean.length) out[messageId] = clean;
    }
    return out;
}

/** Load the log file. Safe to call multiple times — only loads once. */
export function initDB(): Promise<void> {
    if (ready) return Promise.resolve();
    return backend.get()
        .then((data: any) => {
            if (data && typeof data === "object") {
                db.logs = Array.isArray(data.logs) ? data.logs : [];
                db.removedAttachments = sanitizeRemovedAttachments(data.removedAttachments);
                // Apply the configured count/time limits to what was on disk
                // (e.g. a retention window changed while the plugin was closed).
                if (pruneLogs()) persist();
            }
            ready = true;
        })
        .catch(e => {
            logger.error("Failed to load log file, starting fresh", e);
            ready = true;
        });
}

/** Serialised, debounced-ish write. Safe to call from any event handler. */
export function persist(): void {
    const snapshot = db;
    writeChain = writeChain
        .then(() => backend.set(snapshot))
        .catch(e => logger.error("Failed to save log file", e));
}

/**
 * Enforce the configured log limits:
 *  - count limit (settings.messageLimit, 0 = unlimited)
 *  - time limit (settings.messageTimeLimit in days, 0 = unlimited)
 * Keeps rows whose age can't be determined to avoid data loss.
 * @returns true if any rows were removed
 */
export function pruneLogs(): boolean {
    const before = db.logs.length;

    const days = settings.messageTimeLimit;
    if (days > 0) {
        const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
        db.logs = db.logs.filter(l => {
            const t = Date.parse(l.loggedAt || l.timestamp || "");
            return Number.isNaN(t) ? true : t >= cutoff;
        });
    }

    const limit = settings.messageLimit;
    if (limit > 0 && db.logs.length > limit) {
        db.logs.length = limit;
    }

    return db.logs.length !== before;
}

export function addLog(entry: LogEntry): void {
    db.logs.unshift(entry);
    pruneLogs();
    persist();
    notifyLogsChanged();
}

export function addRemovedAttachments(messageId: string, attachments: LogEntry["attachments"]): void {
    if (!messageId || !attachments.length) return;
    const list = db.removedAttachments[messageId] || [];
    for (const a of attachments) {
        if (!a?.id || list.some(x => x.id === a.id)) continue;
        list.push(a);
    }
    db.removedAttachments[messageId] = list;
    persist();
    notifyLogsChanged();
}

export function getRemovedAttachments(messageId: string): LogEntry["attachments"] {
    return db.removedAttachments[messageId] || [];
}

export function clearLogs(): void {
    db.logs = [];
    db.removedAttachments = {};
    persist();
    notifyLogsChanged();
}

// ---------- in-memory message cache (for delete/edit recovery) ----------

const MAX_CACHE = 3000;
const messageCache = new Map<string, any>();

const cacheKey = (channelId: string, messageId: string) => `${channelId}:${messageId}`;

export function cacheMessage(msg: any): void {
    if (!msg?.id || !msg.channel_id) return;
    messageCache.set(cacheKey(msg.channel_id, msg.id), msg);
    if (messageCache.size > MAX_CACHE) {
        const oldest = messageCache.keys().next().value;
        if (oldest !== undefined) messageCache.delete(oldest);
    }
}

export function getCachedMessage(channelId: string, messageId: string): any {
    return messageCache.get(cacheKey(channelId, messageId));
}

/** Access `settings` re-export so other modules can import it from one place if needed */
export { settings };
