import { metro, ui } from "@vendetta";
import { clipboard, FluxDispatcher, moment, React, ReactNative } from "@vendetta/metro/common";
import { showCustomAlert } from "@vendetta/ui/alerts";
import { showToast } from "@vendetta/ui/toasts";

import { getDB, initDB, subscribeLogs } from "../store";
import { LogEntry, LogStatus, SavedAttachment } from "../types";
import { isImageAttachment } from "../utils";

const { View, Text, Image, FlatList, ScrollView, TouchableOpacity, TextInput } = ReactNative;

// Kettu opens custom alerts with Discord's AlertStore.openLazy, which shows a
// fullscreen modal that Android's back button doesn't dismiss. Close it via
// AlertStore, ModalActions, or Navigation.
function closeLogsModal() {
    try {
        const AlertStore = metro.findByProps("openLazy", "close");
        AlertStore?.close?.();
    } catch { /* noop */ }

    try {
        const ModalActions = metro.findByProps("popModal", "popModalSelf", "dismissModal");
        if (ModalActions) {
            ModalActions.popModalSelf?.();
            ModalActions.popModal?.();
            ModalActions.dismissModal?.();
        }
    } catch { /* noop */ }

    try {
        const Navigation = metro.findByProps("pop", "popToTop");
        if (Navigation) {
            Navigation.pop?.();
        }
    } catch { /* noop */ }
}

// Safely navigate to channel AND jump to message using Discord's internal
// Flux actions / channel stores without passing raw /channels/... URLs.
// Calls both selectChannel (to switch UI view) AND jumpToMessage (to fetch & scroll).
function navigateToMessage(entry: LogEntry) {
    // 1. Dismiss log modal overlay first
    closeLogsModal();

    // 2. Select channel to switch active channel view in Discord UI
    try {
        const channelActions = metro.findByProps("selectChannel");
        if (channelActions?.selectChannel) {
            try {
                channelActions.selectChannel({
                    guildId: entry.guildId || "@me",
                    channelId: entry.channelId,
                    messageId: entry.id,
                });
            } catch {
                try {
                    channelActions.selectChannel(entry.guildId || null, entry.channelId, entry.id);
                } catch {
                    channelActions.selectChannel(entry.channelId, entry.id);
                }
            }
        }
    } catch { /* noop */ }

    // 3. Transition router view
    try {
        const router = metro.findByProps("transitionToGuild", "transitionToChannel");
        if (router?.transitionToGuild) {
            router.transitionToGuild({
                guildId: entry.guildId || "@me",
                channelId: entry.channelId,
                messageId: entry.id,
            });
        } else if (router?.transitionToChannel) {
            router.transitionToChannel({
                channelId: entry.channelId,
                messageId: entry.id,
            });
        }
    } catch { /* noop */ }

    // 4. Trigger jumpToMessage to fetch & scroll to message
    try {
        const messageActions = metro.findByProps("jumpToMessage");
        if (messageActions?.jumpToMessage) {
            try {
                messageActions.jumpToMessage({
                    channelId: entry.channelId,
                    messageId: entry.id,
                    flash: true,
                });
            } catch {
                messageActions.jumpToMessage(entry.channelId, entry.id);
            }
        }
    } catch { /* noop */ }

    // 5. Dispatch raw Flux actions as universal fallback
    try {
        FluxDispatcher.dispatch({
            type: "CHANNEL_SELECT",
            guildId: entry.guildId || null,
            channelId: entry.channelId,
            messageId: entry.id,
        });
        FluxDispatcher.dispatch({
            type: "JUMP_TO_MESSAGE",
            channelId: entry.channelId,
            messageId: entry.id,
            flash: true,
        });
    } catch { /* noop */ }
}

const STATUS_LABELS: Record<LogStatus, string> = {
    deleted: "Deleted",
    edited: "Edited",
    ghostPing: "Ghost Ping",
};

const STATUS_COLORS: Record<LogStatus, string> = {
    deleted: "#f23f43",
    edited: "#f0b232",
    ghostPing: "#23a55a",
};

function sc(name: string, fallback: string): string {
    try {
        const v = (ui.semanticColors as any)?.[name];
        if (typeof v === "string") return v;
        if (v && typeof v === "object" && v.color) return v.color;
    } catch { /* noop */ }
    return fallback;
}

function fmtTime(ts?: string): string {
    if (!ts) return "—";
    const m = moment(ts);
    return m.isValid() ? m.format("MMM D, HH:mm:ss") : ts;
}

function closeButton(muted: string) {
    return (
        <TouchableOpacity onPress={closeLogsModal} style={{ padding: 4, marginLeft: 8 }}>
            <Text style={{ color: muted, fontSize: 18, fontWeight: "700" }}>✕</Text>
        </TouchableOpacity>
    );
}

// ---------------------------------------------------------------- thumbnails

function AttachmentThumb({ a, size = 72, onPress }: { a: SavedAttachment; size?: number; onPress?: () => void }) {
    if (!isImageAttachment(a) || (!a.base64 && !a.proxyUrl && !a.url)) return null;
    return (
        <TouchableOpacity onPress={onPress} style={{ marginRight: 6, marginTop: 6 }}>
            <Image
                source={{ uri: a.base64 || a.proxyUrl || a.url }}
                style={{ width: size, height: size, borderRadius: 6, backgroundColor: "#000" }}
                resizeMode="cover"
            />
        </TouchableOpacity>
    );
}

// ---------------------------------------------------------------- row

function LogRow({ entry, onPress, onOpenAttachment }: { entry: LogEntry; onPress: (e: LogEntry) => void; onOpenAttachment?: (a: SavedAttachment) => void }) {
    const textColor = sc("TEXT_NORMAL", "#dbdee1");
    const muted = sc("TEXT_MUTED", "#949ba4");
    const rowBg = sc("BACKGROUND_SECONDARY", "#2b2d31");

    return (
        <TouchableOpacity onPress={() => onPress(entry)} style={{ paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: "rgba(255,255,255,0.06)" }}>
            <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 4 }}>
                {entry.authorAvatar ? (
                    <Image source={{ uri: entry.authorAvatar }} style={{ width: 24, height: 24, borderRadius: 12, marginRight: 8 }} />
                ) : (
                    <View style={{ width: 24, height: 24, borderRadius: 12, marginRight: 8, backgroundColor: rowBg, alignItems: "center", justifyContent: "center" }}>
                        <Text style={{ color: muted, fontSize: 11, fontWeight: "700" }}>{(entry.authorName || "?").charAt(0).toUpperCase()}</Text>
                    </View>
                )}
                <Text style={{ color: textColor, fontWeight: "700", fontSize: 14, flexShrink: 1 }} numberOfLines={1}>{entry.authorName}</Text>
                {entry.bot ? <Text style={{ color: muted, fontSize: 11, marginLeft: 4 }}>BOT</Text> : null}
                <Text style={{ color: muted, fontSize: 12, marginLeft: 8 }} numberOfLines={1}>{fmtTime(entry.loggedAt)}</Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "flex-start" }}>
                <Text style={{ color: textColor, fontSize: 14, flex: 1 }} numberOfLines={3}>
                    {entry.content || (entry.status === "edited" ? "(content removed)" : "(no text)")}
                </Text>
                <View style={{ backgroundColor: STATUS_COLORS[entry.status] + "22", borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2, marginLeft: 8 }}>
                    <Text style={{ color: STATUS_COLORS[entry.status], fontSize: 11, fontWeight: "700" }}>{STATUS_LABELS[entry.status]}</Text>
                </View>
            </View>
            {entry.attachments.length > 0 ? (
                <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
                    {entry.attachments.slice(0, 6).map(a => (
                        <AttachmentThumb key={a.id} a={a} onPress={onOpenAttachment ? () => onOpenAttachment(a) : undefined} />
                    ))}
                    {entry.attachments.length > 6 ? (
                        <Text style={{ color: muted, fontSize: 12, alignSelf: "center", marginLeft: 4 }}>+{entry.attachments.length - 6}</Text>
                    ) : null}
                </View>
            ) : null}
        </TouchableOpacity>
    );
}

// Memoized so rows only re-render when their entry actually changes (the
// modal re-renders on every search keystroke, but unchanged rows can skip).
const LogRowMemo = React.memo(LogRow);

// ---------------------------------------------------------------- attachment viewer

function AttachmentViewer({ a, onBack }: { a: SavedAttachment; onBack: () => void }) {
    const uri = a.base64 || a.proxyUrl || a.url;
    const bg = sc("BACKGROUND_PRIMARY", "#1e1f22");
    const textColor = sc("TEXT_NORMAL", "#dbdee1");
    const muted = sc("TEXT_MUTED", "#949ba4");

    return (
        <View style={{ backgroundColor: bg }}>
            <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 12, paddingTop: 10 }}>
                <TouchableOpacity onPress={onBack} style={{ padding: 4, marginRight: 8 }}>
                    <Text style={{ color: textColor, fontSize: 18, fontWeight: "700" }}>←</Text>
                </TouchableOpacity>
                <Text style={{ color: textColor, fontWeight: "700", fontSize: 15, flex: 1 }} numberOfLines={1}>{a.filename}</Text>
                {closeButton(muted)}
            </View>
            {isImageAttachment(a) ? (
                <Image source={{ uri }} style={{ width: "100%", height: 320 }} resizeMode="contain" />
            ) : (
                <View style={{ padding: 24, alignItems: "center" }}>
                    <Text style={{ color: textColor, fontSize: 16 }}>{a.filename}</Text>
                </View>
            )}
            <Text style={{ color: muted, fontSize: 12, textAlign: "center", paddingHorizontal: 12, paddingTop: 6 }} numberOfLines={1}>
                {a.filename}{a.size ? ` · ${(a.size / 1024).toFixed(0)} KB` : ""}
            </Text>
            <View style={{ flexDirection: "row", justifyContent: "center", padding: 12 }}>
                <TouchableOpacity
                    onPress={() => { clipboard.setString(a.url || uri); showToast("Attachment URL copied"); }}
                    style={{ backgroundColor: "#5865f2", borderRadius: 8, paddingHorizontal: 16, paddingVertical: 8, marginRight: 8 }}
                >
                    <Text style={{ color: "#fff", fontWeight: "700" }}>Copy URL</Text>
                </TouchableOpacity>
                {a.base64 ? (
                    <TouchableOpacity
                        onPress={() => { clipboard.setString(a.base64); showToast("Cached image copied (base64)"); }}
                        style={{ backgroundColor: "rgba(255,255,255,0.1)", borderRadius: 8, paddingHorizontal: 16, paddingVertical: 8, marginRight: 8 }}
                    >
                        <Text style={{ color: textColor, fontWeight: "700" }}>Copy cached</Text>
                    </TouchableOpacity>
                ) : null}
            </View>
        </View>
    );
}

// ---------------------------------------------------------------- detail

function LogDetailView({ entry, onBack, onOpenAttachment }: { entry: LogEntry; onBack: () => void; onOpenAttachment: (a: SavedAttachment) => void }) {
    const bg = sc("BACKGROUND_PRIMARY", "#1e1f22");
    const textColor = sc("TEXT_NORMAL", "#dbdee1");
    const muted = sc("TEXT_MUTED", "#949ba4");

    const actionBtn = { backgroundColor: "rgba(255,255,255,0.1)", borderRadius: 8, paddingHorizontal: 14, paddingVertical: 8, marginRight: 8, marginBottom: 8 };
    const actionText = { color: textColor, fontWeight: "700" as const };

    // Leave the logs overlay and switch to the channel/message using Discord Flux actions
    const jumpToMessage = () => {
        try {
            navigateToMessage(entry);
        } catch {
            showToast("Couldn't jump to message");
        }
    };

    return (
        <View style={{ backgroundColor: bg }}>
            <ScrollView style={{ maxHeight: 420 }}>
                <View style={{ padding: 16 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 8 }}>
                        <TouchableOpacity onPress={onBack} style={{ padding: 4, marginRight: 8 }}>
                            <Text style={{ color: textColor, fontSize: 18, fontWeight: "700" }}>←</Text>
                        </TouchableOpacity>
                        <Text style={{ color: textColor, fontWeight: "700", fontSize: 16, flex: 1 }} numberOfLines={1}>{entry.authorName}</Text>
                        <Text style={{ color: STATUS_COLORS[entry.status], fontWeight: "700", fontSize: 13 }}>{STATUS_LABELS[entry.status]}</Text>
                        {closeButton(muted)}
                    </View>
                    <Text style={{ color: muted, fontSize: 12, marginBottom: 8 }}>{fmtTime(entry.loggedAt)}</Text>

                    {entry.previousContent != null ? (
                        <View style={{ marginBottom: 8 }}>
                            <Text style={{ color: muted, fontSize: 12, marginBottom: 2 }}>Before:</Text>
                            <Text style={{ color: textColor, fontSize: 14 }}>{entry.previousContent || "(no text)"}</Text>
                        </View>
                    ) : null}
                    {entry.newContent != null ? (
                        <View style={{ marginBottom: 8 }}>
                            <Text style={{ color: muted, fontSize: 12, marginBottom: 2 }}>After:</Text>
                            <Text style={{ color: textColor, fontSize: 14 }}>{entry.newContent || "(no text)"}</Text>
                        </View>
                    ) : null}
                    {entry.previousContent == null && entry.newContent == null ? (
                        <Text style={{ color: textColor, fontSize: 14, marginBottom: 8 }}>{entry.content || "(no text)"}</Text>
                    ) : null}

                    {entry.mentionEveryone || entry.mentionedMe ? (
                        <View style={{ marginBottom: 8 }}>
                            {entry.mentionEveryone ? <Text style={{ color: "#f0b232", fontSize: 12 }}>@everyone</Text> : null}
                            {entry.mentionedMe ? <Text style={{ color: "#f23f43", fontSize: 12 }}>You were mentioned</Text> : null}
                        </View>
                    ) : null}

                    <Text style={{ color: muted, fontSize: 11 }}>Channel: {entry.channelId}{entry.guildId ? ` · Guild: ${entry.guildId}` : ""}</Text>
                    <Text style={{ color: muted, fontSize: 11, marginTop: 2 }}>Message ID: {entry.id}</Text>

                    {entry.attachments.length ? (
                        <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 8 }}>
                            {entry.attachments.map(a => (
                                <AttachmentThumb key={a.id} a={a} size={96} onPress={() => onOpenAttachment(a)} />
                            ))}
                        </View>
                    ) : null}
                </View>
            </ScrollView>
            <View style={{ flexDirection: "row", flexWrap: "wrap", padding: 12 }}>
                <TouchableOpacity
                    onPress={() => { clipboard.setString(entry.content || ""); showToast("Content copied"); }}
                    style={actionBtn}
                >
                    <Text style={actionText}>Copy text</Text>
                </TouchableOpacity>
                <TouchableOpacity
                    onPress={() => { clipboard.setString(JSON.stringify(entry)); showToast("Raw data copied"); }}
                    style={actionBtn}
                >
                    <Text style={actionText}>Copy raw</Text>
                </TouchableOpacity>
                <TouchableOpacity
                    onPress={() => { clipboard.setString(entry.id); showToast("Message ID copied"); }}
                    style={actionBtn}
                >
                    <Text style={actionText}>Copy ID</Text>
                </TouchableOpacity>
                <TouchableOpacity
                    onPress={() => { clipboard.setString(entry.authorId); showToast("User ID copied"); }}
                    style={actionBtn}
                >
                    <Text style={actionText}>Copy user ID</Text>
                </TouchableOpacity>
                <TouchableOpacity
                    onPress={jumpToMessage}
                    style={[actionBtn, { backgroundColor: "#5865f2" }]}
                >
                    <Text style={[actionText, { color: "#fff" }]}>Jump to message</Text>
                </TouchableOpacity>
            </View>
        </View>
    );
}

// ---------------------------------------------------------------- main modal

type Filter = "all" | LogStatus;

function LogsModal() {
    const [version, force] = React.useReducer((x: number) => x + 1, 0);
    // rawQuery is what the user types; query is the debounced value the
    // filtering actually runs on, so a keystroke doesn't rescan the whole
    // log file every time.
    const [rawQuery, setRawQuery] = React.useState("");
    const [query, setQuery] = React.useState("");
    const [filter, setFilter] = React.useState<Filter>("all");
    // Internal navigation: the detail and attachment views render inside this
    // same alert, so their back button returns to the log list instead of
    // kicking the user all the way out to the settings page (which is what
    // happened when they were separate showCustomAlert modals — openLazy
    // replaces the current alert, so the list was lost).
    const [selected, setSelected] = React.useState<LogEntry | null>(null);
    const [viewingAttachment, setViewingAttachment] = React.useState<SavedAttachment | null>(null);

    // Live updates: refresh whenever the log DB changes (new logs, clear,
    // import), and once when the DB finishes loading.
    React.useEffect(() => {
        const unsubscribe = subscribeLogs(force);
        initDB().then(() => force());
        return unsubscribe;
    }, []);

    // Debounce the search box: filtering runs at most once per 200ms of
    // typing instead of on every keystroke over the whole log file.
    React.useEffect(() => {
        const t = setTimeout(() => setQuery(rawQuery), 200);
        return () => clearTimeout(t);
    }, [rawQuery]);

    const db = getDB();

    // Lowercased search blob per entry, rebuilt only when the DB changes
    // (keyed on the `force` counter). One cheap substring check per entry
    // at search time instead of re-lowercasing every field per keystroke.
    const searchIndex = React.useMemo(() => {
        const idx = new Map<LogEntry, string>();
        for (const l of db.logs) {
            idx.set(l, [l.content, l.authorName, l.authorId, l.channelId, l.guildId, l.id]
                .map(s => (s || "").toLowerCase())
                .join("\u0001"));
        }
        return idx;
    }, [db.logs, version]);

    const logs = React.useMemo(() => {
        let list = db.logs;
        if (filter !== "all") {
            const want = filter;
            list = list.filter(l => l.status === want);
        }
        const q = query.trim().toLowerCase();
        if (q) {
            list = list.filter(l => searchIndex.get(l)?.includes(q));
        }
        return list;
    }, [db.logs, filter, query, searchIndex, version]);

    // Stable callbacks: rows are memoized, so the handlers must keep the
    // same reference across renders for the memo to actually skip work.
    const handleOpen = React.useCallback((entry: LogEntry) => setSelected(entry), []);
    const handleOpenAttachment = React.useCallback((a: SavedAttachment) => setViewingAttachment(a), []);
    const renderItem = React.useCallback(({ item }: { item: LogEntry }) => (
        <LogRowMemo entry={item} onPress={handleOpen} onOpenAttachment={handleOpenAttachment} />
    ), [handleOpen, handleOpenAttachment]);

    const bg = sc("BACKGROUND_PRIMARY", "#1e1f22");
    const textColor = sc("TEXT_NORMAL", "#dbdee1");
    const muted = sc("TEXT_MUTED", "#949ba4");
    const inputBg = sc("BACKGROUND_TERTIARY", "#111214");

    const filters: { key: Filter; label: string }[] = [
        { key: "all", label: "All" },
        { key: "deleted", label: "Deleted" },
        { key: "edited", label: "Edited" },
        { key: "ghostPing", label: "Ghost Pings" },
    ];

    if (viewingAttachment) {
        return <AttachmentViewer a={viewingAttachment} onBack={() => setViewingAttachment(null)} />;
    }
    if (selected) {
        return <LogDetailView entry={selected} onBack={() => setSelected(null)} onOpenAttachment={setViewingAttachment} />;
    }

    return (
        <View style={{ backgroundColor: bg }}>
            <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingTop: 14, paddingBottom: 8 }}>
                <Text style={{ color: textColor, fontSize: 18, fontWeight: "800", flex: 1 }}>
                    Message Logs ({db.logs.length})
                </Text>
                {closeButton(muted)}
            </View>

            <View style={{ flexDirection: "row", paddingHorizontal: 14, marginBottom: 8 }}>
                {filters.map(f => {
                    const active = filter === f.key;
                    return (
                        <TouchableOpacity
                            key={f.key}
                            onPress={() => setFilter(f.key)}
                            style={{ backgroundColor: active ? "#5865f2" : "rgba(255,255,255,0.08)", borderRadius: 14, paddingHorizontal: 12, paddingVertical: 6, marginRight: 6 }}
                        >
                            <Text style={{ color: active ? "#fff" : textColor, fontSize: 13, fontWeight: "700" }}>{f.label}</Text>
                        </TouchableOpacity>
                    );
                })}
            </View>

            <View style={{ paddingHorizontal: 14, marginBottom: 8 }}>
                <TextInput
                    value={rawQuery}
                    onChangeText={setRawQuery}
                    placeholder="Search content, user, channel, IDs…"
                    placeholderTextColor={muted}
                    style={{ backgroundColor: inputBg, color: textColor, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, fontSize: 14 }}
                />
            </View>

            {logs.length === 0 ? (
                <View style={{ padding: 40, alignItems: "center" }}>
                    <Text style={{ color: muted, fontSize: 14 }}>No logs yet{query ? " matching your search" : ""}</Text>
                </View>
            ) : (
                <FlatList
                    data={logs}
                    keyExtractor={item => item.loggedAt + item.id}
                    renderItem={renderItem}
                    initialNumToRender={12}
                    maxToRenderPerBatch={8}
                    windowSize={5}
                    keyboardShouldPersistTaps="handled"
                    style={{ maxHeight: 380 }}
                />
            )}
        </View>
    );
}

export function openLogs() {
    showCustomAlert(LogsModal, {});
}
