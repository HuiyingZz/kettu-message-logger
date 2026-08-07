import { ui } from "@vendetta";
import { React, ReactNative, clipboard } from "@vendetta/metro/common";
import { Forms } from "@vendetta/ui/components";
import { showConfirmationAlert, showInputAlert } from "@vendetta/ui/alerts";
import { showToast } from "@vendetta/ui/toasts";
import { useProxy } from "@vendetta/storage";

import { settings } from "./settingsStore";
import { getDB, persist, clearLogs, pruneLogs } from "./store";
import { openLogs } from "./components/LogsModal";

const { ScrollView, View, Text, TextInput } = ReactNative;
const { FormSection, FormRow, FormSwitch, FormDivider, FormArrow } = Forms;

// semantic color helpers
function sc(name: string, fallback: string): string {
    try {
        const v = (ui.semanticColors as any)?.[name];
        if (typeof v === "string") return v;
        if (v && typeof v === "object" && v.color) return v.color;
    } catch { /* noop */ }
    return fallback;
}

const TEXT_NORMAL = sc("TEXT_NORMAL", "#dbdee1");
const TEXT_MUTED = sc("TEXT_MUTED", "#949ba4");
const INPUT_BG = sc("BACKGROUND_SECONDARY", "#2b2d31");

// Standalone input row — NOT wrapped in a FormRow, because legacy FormRow
// children are unreliable on Kettu. Plain RN TextInput is fully interactive.
function InputRow(props: {
    label: string;
    subLabel?: string;
    value: string;
    onChange: (v: string) => void;
    placeholder?: string;
    keyboardType?: "default" | "number-pad";
}) {
    return (
        <View style={{ paddingHorizontal: 14, paddingVertical: 10 }}>
            <Text style={{ color: TEXT_NORMAL, fontSize: 15, fontWeight: "600" }}>{props.label}</Text>
            {props.subLabel ? <Text style={{ color: TEXT_MUTED, fontSize: 12, marginTop: 2, marginBottom: 6 }}>{props.subLabel}</Text> : null}
            <TextInput
                value={props.value}
                onChangeText={props.onChange}
                placeholder={props.placeholder}
                placeholderTextColor={TEXT_MUTED}
                keyboardType={props.keyboardType ?? "default"}
                style={{ backgroundColor: INPUT_BG, color: TEXT_NORMAL, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, fontSize: 14 }}
            />
        </View>
    );
}

function exportLogs() {
    const db = getDB();
    // JSONL: one compact JSON object per line — readable, grep-able, small.
    clipboard.setString(db.logs.map(l => JSON.stringify(l)).join("\n"));
    showToast(`Copied ${db.logs.length} logs as JSONL`);
}

function importLogs() {
    showInputAlert({
        title: "Import logs",
        placeholder: "Paste exported JSONL here",
        onConfirm: (text: string) => {
            try {
                const entries: any[] = [];

                // Backwards compatible: a whole JSON array or { logs: [...] } also works.
                try {
                    const data = JSON.parse(text);
                    const arr = Array.isArray(data) ? data : data.logs;
                    if (Array.isArray(arr)) entries.push(...arr);
                } catch {
                    // JSONL: one JSON object per line, skip malformed/empty lines.
                    for (const line of text.split("\n")) {
                        const t = line.trim();
                        if (!t) continue;
                        try { entries.push(JSON.parse(t)); } catch { /* skip */ }
                    }
                }
                if (!entries.length) throw new Error("no valid entries found");

                const db = getDB();
                const existing = new Set(db.logs.map(l => l.id + ":" + (l.loggedAt || "")));
                let added = 0;
                for (const entry of entries) {
                    if (!entry || typeof entry !== "object" || !entry.id) continue;
                    const key = entry.id + ":" + (entry.loggedAt || "");
                    if (existing.has(key)) continue;
                    existing.add(key);
                    db.logs.push(entry);
                    added++;
                }
                db.logs.sort((a, b) => (b.timestamp || "").localeCompare(a.timestamp || ""));
                pruneLogs();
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
                    label="Save deleted messages"
                    subLabel="Log messages that get deleted"
                    trailing={<FormSwitch value={settings.saveDeletedMessages} onValueChange={v => { settings.saveDeletedMessages = v; }} />}
                />
                <FormDivider />
                <FormRow
                    label="Save edited messages"
                    subLabel="Log messages whose content gets edited"
                    trailing={<FormSwitch value={settings.saveEditedMessages} onValueChange={v => { settings.saveEditedMessages = v; }} />}
                />
                <FormDivider />
                <FormRow
                    label="Save deleted images"
                    subLabel="Download deleted images so they survive CDN removal"
                    trailing={<FormSwitch value={settings.saveImages} onValueChange={v => { settings.saveImages = v; }} />}
                />
                <FormDivider />
                <FormRow
                    label="Preserve removed attachments"
                    subLabel="Keep showing attachments that were removed by editing a message"
                    trailing={<FormSwitch value={settings.preserveAttachments} onValueChange={v => { settings.preserveAttachments = v; }} />}
                />
                <FormDivider />
                <FormRow
                    label="Keep deleted messages in chat"
                    subLabel="Keep deleted messages visible (marked as deleted) until you restart the app"
                    trailing={<FormSwitch value={settings.keepMessagesInChat} onValueChange={v => { settings.keepMessagesInChat = v; }} />}
                />
                <FormDivider />
                <FormRow
                    label="Save ghost pings"
                    subLabel="Log messages that pinged you or @everyone, then got deleted"
                    trailing={<FormSwitch value={settings.saveGhostPings} onValueChange={v => { settings.saveGhostPings = v; }} />}
                />
            </FormSection>

            <FormSection title="Filters">
                <FormRow
                    label="Log all DMs"
                    subLabel="Log messages from DMs even when they aren't whitelisted"
                    trailing={<FormSwitch value={settings.alwaysLogDMs} onValueChange={v => { settings.alwaysLogDMs = v; }} />}
                />
                <FormDivider />
                <FormRow
                    label="Log all servers"
                    subLabel="Log messages in every channel Discord delivers events for (current + subscribed channels); arbitrary channels can't be fetched retroactively."
                    trailing={<FormSwitch value={settings.cacheAllMessages} onValueChange={v => { settings.cacheAllMessages = v; }} />}
                />
                <FormDivider />
                <FormRow
                    label="Ignore bots"
                    subLabel="Don't log messages from bot accounts"
                    trailing={<FormSwitch value={settings.ignoreBots} onValueChange={v => { settings.ignoreBots = v; }} />}
                />
                <FormDivider />
                <FormRow
                    label="Ignore yourself"
                    subLabel="Don't log your own messages"
                    trailing={<FormSwitch value={settings.ignoreSelf} onValueChange={v => { settings.ignoreSelf = v; }} />}
                />
                <FormDivider />
                <InputRow label="Blacklist" subLabel="Never log messages from these users, channels or servers (comma-separated IDs). Overridden by the whitelist." value={settings.blacklist} onChange={v => { settings.blacklist = v; }} placeholder="123456789,987654321" />
                <FormDivider />
                <InputRow label="Whitelist" subLabel="Always log messages from these users, channels or servers (comma-separated IDs). Overrides the blacklist." value={settings.whitelist} onChange={v => { settings.whitelist = v; }} placeholder="123456789" />
            </FormSection>

            <FormSection title="Data">
                <InputRow label="Message limit" subLabel="Maximum number of stored logs (0 = unlimited)" value={String(settings.messageLimit)} onChange={v => { settings.messageLimit = parseInt(v, 10) || 0; }} keyboardType="number-pad" placeholder="1000" />
                <FormDivider />
                <InputRow label="Message time limit (days)" subLabel="Only keep logs from the last N days (0 = unlimited)" value={String(settings.messageTimeLimit)} onChange={v => { settings.messageTimeLimit = parseInt(v, 10) || 0; }} keyboardType="number-pad" placeholder="0" />
                <FormDivider />
                <InputRow label="Max cached image size (KB)" subLabel="Images larger than this aren't downloaded" value={String(settings.maxImageSizeKB)} onChange={v => { settings.maxImageSizeKB = parseInt(v, 10) || 0; }} keyboardType="number-pad" placeholder="3000" />
                <FormDivider />
                <FormRow label="Open logs" subLabel="View deleted, edited and ghost-pinged messages" onPress={openLogs} trailing={<FormArrow />} />
                <FormDivider />
                <FormRow label="Export logs" subLabel="Copy all logs as JSONL" onPress={exportLogs} trailing={<FormArrow />} />
                <FormDivider />
                <FormRow label="Import logs" subLabel="Restore logs from exported JSONL" onPress={importLogs} trailing={<FormArrow />} />
                <FormDivider />
                <FormRow label="Clear logs" subLabel="Delete all logged messages" onPress={confirmClearLogs} />
            </FormSection>
        </ScrollView>
    );
}
