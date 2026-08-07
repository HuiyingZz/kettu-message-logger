export type LogStatus = "deleted" | "edited" | "ghostPing";

export interface SavedAttachment {
    id: string;
    url: string;
    proxyUrl?: string;
    /** snake_case variant Discord's renderer reads for the actual image source */
    proxy_url?: string;
    contentType?: string;
    /** snake_case variant Discord's renderer reads */
    content_type?: string;
    filename: string;
    size?: number;
    width?: number;
    height?: number;
    /** base64 data URI, only when the image was downloaded for safekeeping */
    base64?: string;
}

export interface LogEntry {
    id: string;
    channelId: string;
    guildId?: string;
    authorId: string;
    authorName: string;
    authorAvatar?: string;
    bot?: boolean;
    content: string;
    /** content before an edit */
    previousContent?: string;
    /** content after an edit */
    newContent?: string;
    /** original message timestamp */
    timestamp: string;
    /** when the event was logged */
    loggedAt: string;
    status: LogStatus;
    attachments: SavedAttachment[];
    mentionEveryone?: boolean;
    mentionedMe?: boolean;
    type?: number;
}

export interface LogDB {
    logs: LogEntry[];
    /** attachments that were removed from messages via editing, keyed by message id */
    removedAttachments: Record<string, SavedAttachment[]>;
}

export interface SettingsStore {
    saveDeletedMessages: boolean;
    saveEditedMessages: boolean;
    saveGhostPings: boolean;
    saveImages: boolean;
    preserveAttachments: boolean;
    keepMessagesInChat: boolean;
    cacheAllMessages: boolean;
    ignoreBots: boolean;
    ignoreSelf: boolean;
    alwaysLogDMs: boolean;
    messageLimit: number;
    /** maximum age of stored logs in days; 0 = unlimited */
    messageTimeLimit: number;
    maxImageSizeKB: number;
    whitelist: string;
    blacklist: string;
}
