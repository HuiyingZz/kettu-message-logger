import { React, ReactNative, clipboard } from "@vendetta/metro/common";
import { Forms } from "@vendetta/ui/components";
import { showConfirmationAlert, showInputAlert } from "@vendetta/ui/alerts";
import { showToast } from "@vendetta/ui/toasts";
import { useProxy } from "@vendetta/storage";

import { settings } from "./settingsStore";
import { getDB, persist, clearLogs } from "./store";
import { openLogs } from "./components/LogsModal";

const { ScrollView } = ReactNative;
const { FormSection, FormRow, FormSwitch, FormDivider, FormArrow } = Forms;

// semantic color helpers (TEXT_NORMAL / TEXT_MUTED / BACKGROUND_SECONDARY)
function sem(name: string, fallback: string): string {
    try {
        const c = (window.vendetta?.ui?.semanticColors as any)?.[name];
        if (typeof c === "string") return c;
        if (c && typeof c === "object" && c.color) return c.color;
    } catch { /* noop */ }
    return fallback;
}

const TEXT_NORMAL = sem("TEXT_NORMAL", "#dbdee1");
const TEXT_MUTED = sem("TEXT_MUTED", "#949ba4");
const INPUT_BG = sem("BACKGROUND_SECONDARY", "#2b2d31");

function TextField(props: {
    value: string;
    onChange: (v: string) => void;
    placeholder?: string;
    keyboardType?: "default" | "number-pad";
}) {
    const { TextInput } = ReactNative;
    return (
        <TextInput
            value={props.value}
            onChangeText={props.onChange}
            placeholder={props.placeholder}
            placeholderTextColor={TEXT_MUTED}
            keyboardType={props.keyboardType ?? "default"}
            style={{
                backgroundColor: INPUT_BG,
                color: TEXT_NORMAL,
                borderRadius: 8,
                paddingHorizontal: 12,
                paddingVertical: 8,
                fontSize: 14,
                marginTop: 6,
            }}
        />
    );
}

function exportLogs() {
    const db = getDB();
    clipboard.setString(JSON.stringify(db.logs));
    showToast(`Copied ${db.logs.length} logs as JSON`);
}

function importLogs() {
    showInputAlert({
        title: "Import logs",
        placeholder: "Paste exported JSON here",
        onConfirm: (text: string) => {
            try {
                const data = JSON.parse(text);
                const arr = Array.isArray(data) ? data : data.logs;
                if (!Array.isArray(arr)) throw new Error("invalid format");

                const db = getDB();
                const existing = new Set(db.logs.map(l => l.id + ":" + (l.loggedAt || "")));
                let added = 0;
                for (const entry of arr) {
                    if (!entry || typeof entry !== "object" || !entry.id) continue;
                    const key = entry.id + ":" + (entry.loggedAt || "");
                    if (existing.has(key)) continue;
                    existing.add(key);
                    db.logs.push(entry);
                    added++;
                }
                db.logs.sort((a, b) => (b.timestamp || "").localeCompare(a.timestamp || ""));
                persist();
                showToast(`Imported ${added} logs`);
            } catch (e: any) {
                showToast(`Import failed: ${e?.message ?? "unknown error"}`);
            }
        },
    });
}

function confirmClearLogs() {
    showConfirmationAlert({
        title: "Clear logs",
        content: "This will permanently delete all logged messages. Are you sure?",
        confirmText: "Clear",
        cancelText: "Cancel",
        confirmColor: "red" as any,
        onConfirm: () => {
            clearLogs();
            showToast("Logs cleared");
        },
    });
}

export default function KettuMessageLoggerSettings() {
    useProxy(settings);

    return (
        <ScrollView>
            <FormSection title="General">
                <FormRow
                    label="Save deleted & edited messages"
                    subLabel="Log messages that get deleted or edited"
                    trailing={<FormSwitch value={settings.saveMessages} onValueChange={v => { settings.saveMessages = v; }} />}
                />
                <FormDivider />
                <FormRow
                    label="Save deleted images"
                    subLabel="Download deleted attachments so they survive CDN removal"
                    trailing={<FormSwitch value={settings.saveImages} onValueChange={v => { settings.saveImages = v; }} />}
                />
                <FormDivider />
                <FormRow
                    label="Preserve removed attachments"
                    subLabel="Keep showing images that were removed by editing a message"
                    trailing={<FormSwitch value={settings.preserveAttachments} onValueChange={v => { settings.preserveAttachments = v; }} />}
                />
                <FormDivider />
                <FormRow
                    label="Cache messages from all servers"
                    subLabel="Also log messages in servers you haven't opened"
                    trailing={<FormSwitch value={settings.cacheAllMessages} onValueChange={v => { settings.cacheAllMessages = v; }} />}
                />
                <FormRow
                    label="Keep deleted messages in chat"
                    subLabel="Deleted messages stay visible (marked as deleted) until you restart the app"
                    trailing={<FormSwitch value={settings.keepMessagesInChat} onValueChange={v => { settings.keepMessagesInChat = v; }} />}
                />
            </FormSection>

            <FormSection title="Filters">
                <FormRow
                    label="Always log DMs"
                    trailing={<FormSwitch value={settings.alwaysLogDMs} onValueChange={v => { settings.alwaysLogDMs = v; }} />}
                />
                <FormDivider />
                <FormRow
                    label="Ignore bots"
                    trailing={<FormSwitch value={settings.ignoreBots} onValueChange={v => { settings.ignoreBots = v; }} />}
                />
                <FormDivider />
                <FormRow
                    label="Ignore yourself"
                    trailing={<FormSwitch value={settings.ignoreSelf} onValueChange={v => { settings.ignoreSelf = v; }} />}
                />
                <FormDivider />
                <FormRow label="Blacklist" subLabel="User, channel or server IDs, comma separated. These are never logged.">
                    <TextField value={settings.blacklist} onChange={v => { settings.blacklist = v; }} placeholder="123456789,987654321" />
                </FormRow>
                <FormDivider />
                <FormRow label="Whitelist" subLabel="Always log these users/channels/servers. Overrides the blacklist.">
                    <TextField value={settings.whitelist} onChange={v => { settings.whitelist = v; }} placeholder="123456789" />
                </FormRow>
            </FormSection>

            <FormSection title="Data">
                <FormRow label="Message limit" subLabel="Maximum number of stored logs (0 = unlimited)">
                    <TextField value={String(settings.messageLimit)} onChange={v => { settings.messageLimit = parseInt(v, 10) || 0; }} keyboardType="number-pad" placeholder="1000" />
                </FormRow>
                <FormDivider />
                <FormRow label="Max cached image size (KB)" subLabel="Images larger than this aren't downloaded">
                    <TextField value={String(settings.maxImageSizeKB)} onChange={v => { settings.maxImageSizeKB = parseInt(v, 10) || 0; }} keyboardType="number-pad" placeholder="3000" />
                </FormRow>
                <FormDivider />
                <FormRow label="Open logs" subLabel="View deleted, edited and ghost-pinged messages" onPress={openLogs} trailing={<FormArrow />} />
                <FormDivider />
                <FormRow label="Export logs" subLabel="Copy all logs as JSON" onPress={exportLogs} trailing={<FormArrow />} />
                <FormDivider />
                <FormRow label="Import logs" subLabel="Restore logs from exported JSON" onPress={importLogs} trailing={<FormArrow />} />
                <FormDivider />
                <FormRow label="Clear logs" subLabel="Delete all logged messages" onPress={confirmClearLogs} />
            </FormSection>
        </ScrollView>
    );
}
