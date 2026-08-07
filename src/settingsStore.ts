import { storage } from "@vendetta/plugin";

import { SettingsStore } from "./types";

export const settings: SettingsStore = storage;

export const defaults: SettingsStore = {
    saveDeletedMessages: true,
    saveEditedMessages: true,
    saveGhostPings: true,
    saveImages: false,
    preserveAttachments: true,
    keepMessagesInChat: true,
    cacheAllMessages: false,
    ignoreBots: false,
    ignoreSelf: false,
    alwaysLogDMs: true,
    messageLimit: 1000,
    messageTimeLimit: 0,
    maxImageSizeKB: 3000,
    whitelist: "",
    blacklist: "",
};

export function makeDefaults(obj: any, dflt: any) {
    for (const k in dflt) {
        const v = dflt[k];
        if (v && typeof v === "object" && !Array.isArray(v)) {
            if (!obj[k] || typeof obj[k] !== "object" || Array.isArray(obj[k])) obj[k] = {};
            makeDefaults(obj[k], v);
        } else if (obj[k] == null) {
            obj[k] = v;
        }
    }
}

// v1 stored a single `saveMessages` toggle; v2+ split it into independent
// saveDeletedMessages / saveEditedMessages / saveGhostPings. Run before
// makeDefaults so the stored value wins over the new defaults. Ghost pings
// were unconditionally captured in v1/v2, so saveGhostPings keeps its
// default of true via makeDefaults.
if (typeof settings.saveMessages === "boolean") {
    if (settings.saveDeletedMessages == null) settings.saveDeletedMessages = settings.saveMessages;
    if (settings.saveEditedMessages == null) settings.saveEditedMessages = settings.saveMessages;
    try { delete (settings as any).saveMessages; } catch { /* legacy key left in place, harmless */ }
}

makeDefaults(settings, defaults);
