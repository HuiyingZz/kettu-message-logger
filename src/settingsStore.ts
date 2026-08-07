import { storage } from "@vendetta/plugin";

import { SettingsStore } from "./types";

export const settings: SettingsStore = storage;

export const defaults: SettingsStore = {
    saveMessages: true,
    saveImages: false,
    preserveAttachments: true,
    keepMessagesInChat: true,
    cacheAllMessages: false,
    ignoreBots: false,
    ignoreSelf: false,
    alwaysLogDMs: true,
    messageLimit: 1000,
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

makeDefaults(settings, defaults);
