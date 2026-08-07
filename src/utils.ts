import { makeDefaults, settings } from "./settingsStore";
import { SavedAttachment } from "./types";

const EPHEMERAL_FLAG = 64;

const splitIds = (raw: string): string[] =>
    String(raw || "").split(",").map(s => s.trim()).filter(Boolean);

export function cleanupAuthor(author: any): { id: string; name: string; avatar?: string; bot?: boolean } {
    const ret = {
        id: author?.id,
        name: author?.global_name ?? author?.username ?? "Unknown",
        avatar: undefined as string | undefined,
        bot: Boolean(author?.bot),
    };
    if (author?.id && author?.avatar) {
        ret.avatar = `https://cdn.discordapp.com/avatars/${author.id}/${author.avatar}.png?size=64`;
    }
    return ret;
}

export function toSavedAttachment(a: any): SavedAttachment {
    // url must NEVER be undefined: Discord's renderer does attachment.url.endsWith(...)
    // and crashes on undefined. Fall back to proxy_url, then an empty string.
    const url = a?.url || a?.proxy_url || "";
    return {
        id: a?.id,
        url,
        proxyUrl: a?.proxy_url || a?.url || "",
        filename: a?.filename ?? "attachment",
        size: a?.size,
        width: a?.width,
        height: a?.height,
        contentType: a?.content_type,
    };
}

function firstUrl(a: any, ...keys: string[]): string {
    for (const k of keys) {
        const v = a?.[k];
        if (typeof v === "string" && v.trim().length > 0) return v;
    }
    return "";
}

/**
 * Convert a saved/legacy attachment into the shape Discord's attachment
 * renderer expects for `message.attachments`. Guarantees:
 *  - `url` is a non-empty string (falls back to proxy_url / proxyUrl) —
 *    Discord's transformMessageAttachments calls attachment.url.endsWith()
 *    and crashes on undefined.
 *  - snake_case `proxy_url` / `content_type` are present — Discord's Image
 *    component reads those to actually load the file.
 * Returns null for non-objects or attachments that have no usable URL at all.
 */
export function toRenderableAttachment(a: any): SavedAttachment | null {
    if (!a || typeof a !== "object") return null;
    const url = firstUrl(a, "url", "proxyUrl", "proxy_url");
    if (!url) return null;
    const proxyUrl = firstUrl(a, "proxyUrl", "proxy_url") || url;
    return {
        id: a.id,
        url,
        proxyUrl,
        proxy_url: proxyUrl,
        contentType: a.content_type || a.contentType,
        content_type: a.content_type || a.contentType,
        filename: a.filename ?? "attachment",
        size: a.size,
        width: a.width,
        height: a.height,
        base64: a.base64,
    };
}

export function isImageAttachment(a: SavedAttachment): boolean {
    if (!a) return false;
    const ct = a.contentType || "";
    if (ct.startsWith("image/")) return true;
    return /\.(png|jpe?g|gif|webp|bmp)(\?|$)/i.test(a.url || "");
}

/** @returns true if the message should be ignored (not logged) */
export function shouldIgnore(msg: any): boolean {
    if (!msg) return true;
    // ephemeral messages can't be logged meaningfully
    if ((msg.flags ?? 0) & EPHEMERAL_FLAG) return true;

    const authorId = msg.author?.id;
    const channelId = msg.channel_id;
    const guildId = msg.guild_id;
    const isDM = !!channelId && !guildId;

    if (settings.ignoreSelf && authorId === getCurrentUserId()) return true;
    if (settings.ignoreBots && msg.author?.bot) return true;

    const whitelist = splitIds(settings.whitelist);
    const blacklist = splitIds(settings.blacklist);

    // Whitelist wins over blacklist
    if (whitelist.length) {
        if (whitelist.includes(authorId) || whitelist.includes(channelId) || (guildId && whitelist.includes(guildId))) {
            return false;
        }
    }

    if (blacklist.includes(authorId) || blacklist.includes(channelId) || (guildId && blacklist.includes(guildId))) {
        return true;
    }

    return false;
}

/** @returns true if the message should be cached for future delete/edit recovery */
export function shouldCache(msg: any): boolean {
    if (!msg) return false;
    if (settings.cacheAllMessages) return true;
    if (settings.alwaysLogDMs && !msg.guild_id) return true;

    const whitelist = splitIds(settings.whitelist);
    if (whitelist.includes(msg.author?.id) || whitelist.includes(msg.channel_id) || whitelist.includes(msg.guild_id)) {
        return true;
    }

    return false;
}

export function isGhostPing(msg: any, myId?: string): boolean {
    if (!msg) return false;
    return Boolean(
        msg.mention_everyone ||
        (Array.isArray(msg.mentions) && msg.mentions.some(m => (typeof m === "string" ? m : m?.id) === myId))
    );
}

let UserStore: any;
export function getCurrentUserId(): string | undefined {
    try {
        UserStore ??= window.vendetta.metro.findByStoreName("UserStore");
        return UserStore?.getCurrentUser?.()?.id;
    } catch {
        return undefined;
    }
}

/** Download an image into a base64 data URI. Returns undefined on failure or when too large. */
export function downloadImageToDataURI(url: string, maxKB: number): Promise<string | undefined> {
    if (!url) return Promise.resolve(undefined);
    return fetch(url)
        .then(res => {
            if (!res.ok) return undefined;
            return res.arrayBuffer();
        })
        .then(buf => {
            if (!buf) return undefined;
            const bytes = new Uint8Array(buf);
            // 0 = unlimited, matching the other Data settings
            if (maxKB > 0 && bytes.length > maxKB * 1024) return undefined;
            let binary = "";
            const CHUNK = 0x8000;
            for (let i = 0; i < bytes.length; i += CHUNK) {
                binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
            }
            return "data:image/jpeg;base64," + btoa(binary);
        })
        .catch(() => undefined);
}

export function dedupeById<T extends { id?: string }>(items: T[]): T[] {
    const seen = new Set<string>();
    const out: T[] = [];
    for (const item of items) {
        if (!item?.id || seen.has(item.id)) continue;
        seen.add(item.id);
        out.push(item);
    }
    return out;
}

export { makeDefaults };
