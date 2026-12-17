// Quota for Rune: reads local OpenCode server data and draws subscription limits, usage
// analytics and charts in Rune Desktop (OpenCode 2.6+).
// All data comes from the running OpenCode server; the plugin makes no external requests.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const {
    RPC_ID,
    DEFAULT_USAGE_RANGE,
    USAGE_RANGES,
    collectGroups,
    tone,
    worstPct,
    shortLabel,
    resetLabel,
    clockLabel,
    itemHelp,
    formatNumber,
    formatCompact,
    formatUsd,
    usageAnalytics,
    normalizeSessions,
    CHAT_SORTS,
    chatTokens,
    sortSessions,
    dailyChart,
    stripMode,
} = require("./lib");

const POLL_MS = 30000;
const SESSION_LIMIT = 1000;
const CHAT_PREVIEW_LIMIT = 8;
const CHAT_REPORT_CONCURRENCY = 4;
const CHART_MAX_BARS = 92;
const CHART_HEIGHT = 52;
const PROVIDER_FILLS = Object.freeze([
    "accent",
    "status-success",
    "status-info",
    "status-warning",
    "avatar-purple",
    "avatar-orange",
    "avatar-cyan",
    "avatar-blue",
]);

const stripTrackStyle = (w) => ({
    w,
    h: 4,
    radius: 2,
    fill: "surface-3",
    clip: true,
});
const panelTrack = Object.freeze({ w: "full", h: 8, radius: 4, fill: "surface-3", clip: true });

/**
 * @param {{ id: string, label: string, kind: string, pct: number | null, valueText: string, secondary: string, resetsAt?: string }} row
 * @param {{ barW: number, showLabel: boolean, compact: boolean, groupLabel: string }} opts
 */
function stripItem(row, opts) {
    const color = row.pct != null ? tone(row.pct) : "text-strong";
    /** @type {UiNode[]} */
    const children = [];
    if (opts.showLabel) {
        children.push(
            ui.text(shortLabel(row.label), {
                size: 11,
                color: "text-weak",
                noWrap: true,
            })
        );
    }
    if (row.pct != null) {
        children.push(
            ui.box(stripTrackStyle(opts.barW), [
                ui.box({
                    w: `${row.pct}%`,
                    h: 4,
                    radius: 2,
                    fill: tone(row.pct),
                }),
            ])
        );
    }
    /** @type {any} */
    const textProps = {
        size: 11,
        weight: "semibold",
        color,
        noWrap: true,
    };
    if (row.pct != null) {
        textProps.tabular = true;
        textProps.minW = opts.barW < 30 ? 24 : 27;
        textProps.textAlign = "end";
    } else {
        textProps.truncate = true;
        textProps.maxW = opts.compact ? 70 : 120;
    }
    children.push(ui.text(row.valueText, textProps));
    return ui.row(
        {
            key: `quota-strip-item-${row.id}`,
            gap: 4,
            align: "center",
            help: itemHelp(opts.groupLabel, row),
        },
        children
    );
}

/** @param {string} key @param {string} label @param {string} value @param {string} help */
function metricTile(key, label, value, help) {
    return ui.col(
        {
            key,
            grow: 1,
            minW: 0,
            gap: 2,
            pad: 8,
            radius: 6,
            fill: "surface-2",
            help,
        },
        [
            ui.text(label, { size: 10, color: "text-faint", noWrap: true, truncate: true }),
            ui.text(value, {
                size: 15,
                weight: "semibold",
                tabular: true,
                color: "text-strong",
                noWrap: true,
                truncate: true,
            }),
        ]
    );
}

/** @param {string} date */
function shortDate(date) {
    return typeof date === "string" && date.length >= 10 ? date.slice(5) : String(date || "");
}

/** @param {any} model */
function modelHelp(model) {
    const parts = [
        `${model.providerName} · ${model.modelID}`,
        `${model.tokensText} tokens`,
        `${model.shareText} of tokens`,
    ];
    if (model.breakdownText) {
        parts.push(model.breakdownText);
    }
    if (model.costUsd > 0) {
        parts.push(`${model.costText} API cost`);
    }
    if (model.unpricedTokens > 0) {
        parts.push(`${model.unpricedText} unpriced`);
    }
    return parts.join(" · ");
}

/** Stable color per model id so the same model keeps its color in every list. @param {string} id */
function modelColor(id) {
    const text = String(id || "");
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return PROVIDER_FILLS[(hash >>> 0) % PROVIDER_FILLS.length];
}

/** @param {any} model @param {string} keyPrefix */
function modelRow(model, keyPrefix) {
    const fill = modelColor(model.id);
    const share = Math.max(0, Math.min(100, Number(model.sharePct) || 0));
    const visiblePct = share > 0 ? Math.max(2, share) : 0;
    return ui.row(
        {
            key: `${keyPrefix}-model-${model.id}`,
            w: "full",
            gap: 6,
            align: "center",
            help: modelHelp(model),
        },
        [
            ui.box({ w: 7, h: 7, radius: 3.5, fill }),
            ui.text(model.label, {
                size: 11,
                color: "text-base",
                grow: 1,
                minW: 0,
                noWrap: true,
                truncate: true,
            }),
            ui.box({ w: 32, h: 4, radius: 2, fill: "surface-3", clip: true }, [
                ui.box({ w: `${visiblePct}%`, h: 4, radius: 2, fill }),
            ]),
            ui.text(model.tokensText, {
                size: 10,
                tabular: true,
                color: "text-faint",
                noWrap: true,
                minW: 44,
                textAlign: "end",
            }),
            ui.text(model.shareText, {
                size: 11,
                weight: "semibold",
                tabular: true,
                color: "text-strong",
                noWrap: true,
                minW: 40,
                textAlign: "end",
            }),
        ]
    );
}

module.exports = plugin.defineWindow((ctx) => {
    const Server = ctx.GetService("Server");
    const Layout = ctx.GetService("Layout");
    const Theme = ctx.GetService("Theme");
    const I18n = ctx.GetService("I18n");

    const changed = ctx.CreateSignal();
    /** @type {any} */
    let snapshot = null;
    /** @type {any} */
    let usageReport = null;
    /** @type {any[]} */
    let sessions = [];
    /** @type {Record<string, any>} */
    const chatReports = {};
    /** @type {Record<string, string>} */
    const chatErrors = {};
    /** @type {Record<string, boolean>} */
    const chatLoading = {};
    /** @type {Record<string, Promise<void>>} */
    const chatInflight = {};
    /** @type {Record<string, number>} */
    const chatStamps = {};
    /** @type {Record<string, boolean>} */
    const chatForceAfter = {};
    /** @type {{ id: string, force: boolean }[]} */
    const chatQueue = [];
    let chatActive = 0;
    /** @type {"recent"|"tokens"|"model"} */
    let chatSort = "recent";
    let selectedRange = DEFAULT_USAGE_RANGE;
    let selectedSessionId = null;
    let analyticsOpen = false;
    let chatsExpanded = false;
    let updatedAt = 0;
    let error = "";
    let usageError = "";
    let sessionsError = "";
    let busy = false;
    let usageLoading = false;
    let sessionsLoading = false;
    let inflight = false;
    let usageInflight = false;
    let sessionsInflight = false;
    let queuedForce = false;
    let pendingUsage = null;
    let sessionsLoaded = false;
    let disposed = false;
    let retryTimer = null;
    let pollTimer = null;

    /** @param {number} ms @param {"time"|"monthDayTime"|"dateTime"} [style] */
    function localTime(ms, style = "time") {
        if (!Number.isFinite(ms) || ms <= 0) {
            return "";
        }
        try {
            const text = I18n.Date(ms, style);
            if (text) {
                return text;
            }
        } catch (e) {
            // fall back to a plain clock below
        }
        return clockLabel(ms);
    }

    function scheduleRetry(delayMs) {
        if (disposed || retryTimer != null) {
            return;
        }
        retryTimer = setTimeout(() => {
            retryTimer = null;
            load(false);
        }, delayMs);
    }

    /** @param {string} method @param {any} input */
    async function rpc(method, input) {
        const res = await Server.RpcAsync(RPC_ID, method, input);
        if (!res || !res.ok) {
            const reason = res && (res.error || res.text || (res.status ? `HTTP ${res.status}` : ""));
            throw new Error(reason || "RPC error");
        }
        const body = res.json;
        return body && body.output !== undefined ? body.output : body;
    }

    /** @param {boolean} forceRefresh */
    async function load(forceRefresh) {
        if (disposed) {
            return;
        }
        if (inflight) {
            if (forceRefresh) {
                queuedForce = true;
            }
            return;
        }
        inflight = true;
        busy = true;
        changed.Fire();
        try {
            let snap;
            try {
                const output = await rpc(forceRefresh ? "refresh" : "snapshot", forceRefresh ? { reason: "manual" } : {});
                snap = output && output.snapshot;
            } catch (e) {
                if (!forceRefresh) {
                    throw e;
                }
                const output = await rpc("snapshot", {});
                snap = output && output.snapshot;
            }
            if (!snap) {
                throw new Error("Empty quota snapshot");
            }
            snapshot = snap;
            updatedAt = Date.now();
            error = "";
            const refreshing =
                Array.isArray(snap.providers) && snap.providers.some((p) => p && p.refreshing === true);
            if (refreshing) {
                scheduleRetry(2000);
            }
        } catch (e) {
            error = e && e.message ? String(e.message) : String(e);
        } finally {
            inflight = false;
            busy = false;
            changed.Fire();
            if (queuedForce && !disposed) {
                queuedForce = false;
                task.spawn(() => load(true));
            }
        }
    }

    /** @param {string} [range] @param {boolean} [forceRefresh] */
    async function loadUsage(range = selectedRange, forceRefresh = false) {
        if (disposed) {
            return;
        }
        if (usageInflight) {
            pendingUsage = { range, force: forceRefresh };
            return;
        }
        usageInflight = true;
        usageLoading = true;
        changed.Fire();
        try {
            const output = await rpc("usage", { range });
            const report = output && output.report;
            if (!report) {
                throw new Error("Empty usage report");
            }
            if (range === selectedRange) {
                usageReport = report;
                usageError = "";
            }
        } catch (e) {
            if (range === selectedRange) {
                usageError = e && e.message ? String(e.message) : String(e);
            }
        } finally {
            usageInflight = false;
            usageLoading = false;
            changed.Fire();
            if (pendingUsage && !disposed) {
                const next = pendingUsage;
                pendingUsage = null;
                task.spawn(() => loadUsage(next.range, next.force));
            }
        }
    }

    async function loadSessions() {
        if (disposed || sessionsInflight) {
            return;
        }
        sessionsInflight = true;
        sessionsLoading = true;
        changed.Fire();
        try {
            // shortcut: first 1000 root chats; paginate cursor.next if the local history exceeds it
            const res = await Server.RequestAsync(
                "GET",
                `/api/session?limit=${SESSION_LIMIT}&parentID=null&order=desc`
            );
            if (!res || !res.ok) {
                const reason = res && (res.error || res.text || (res.status ? `HTTP ${res.status}` : ""));
                throw new Error(reason || "Session list unavailable");
            }
            const body = res.json;
            const data = body && Array.isArray(body.data) ? body.data : [];
            const nextSessions = normalizeSessions(data, 0);
            const nextIds = new Set(nextSessions.map((session) => session.id));
            for (const session of nextSessions) {
                const stamp = chatStamps[session.id];
                if (stamp != null && stamp !== session.updatedAt) {
                    delete chatReports[session.id];
                    delete chatErrors[session.id];
                    delete chatStamps[session.id];
                }
            }
            for (const id of Object.keys(chatReports)) {
                if (!nextIds.has(id)) {
                    delete chatReports[id];
                    delete chatErrors[id];
                    delete chatStamps[id];
                }
            }
            for (const id of Object.keys(chatErrors)) {
                if (!nextIds.has(id)) {
                    delete chatErrors[id];
                }
            }
            sessions = nextSessions;
            if (selectedSessionId && !nextIds.has(selectedSessionId)) {
                selectedSessionId = null;
            }
            sessionsLoaded = true;
            sessionsError = "";
            pruneChatQueue();
            if (analyticsOpen) {
                loadChatReports(false);
                if (selectedSessionId) {
                    enqueueChatReport(selectedSessionId, false);
                }
            }
        } catch (e) {
            sessionsError = e && e.message ? String(e.message) : String(e);
        } finally {
            sessionsInflight = false;
            sessionsLoading = false;
            changed.Fire();
        }
    }

    /** @param {string} sessionId */
    function currentSessionStamp(sessionId) {
        const session = sessions.find((item) => item.id === sessionId);
        return session ? session.updatedAt : 0;
    }

    /** @param {string} sessionId @param {boolean} [forceRefresh] */
    function loadChatReport(sessionId, forceRefresh = false) {
        if (disposed || !sessionId) {
            return Promise.resolve();
        }
        if (chatInflight[sessionId]) {
            if (forceRefresh) {
                chatForceAfter[sessionId] = true;
            }
            return chatInflight[sessionId];
        }
        if (!forceRefresh && chatReports[sessionId]) {
            return Promise.resolve();
        }
        const startStamp = currentSessionStamp(sessionId);
        let reloadAfter = false;
        chatLoading[sessionId] = true;
        delete chatErrors[sessionId];
        changed.Fire();
        const request = (async () => {
            try {
                const output = await rpc("usage", { range: "session", sessionID: sessionId });
                const report = output && output.report;
                const info = usageAnalytics(report);
                if (!info) {
                    throw new Error("Empty chat usage report");
                }
                const stamp = currentSessionStamp(sessionId);
                chatReports[sessionId] = info;
                chatStamps[sessionId] = stamp;
                delete chatErrors[sessionId];
                if (stamp !== startStamp) {
                    reloadAfter = true;
                }
            } catch (e) {
                if (!chatReports[sessionId]) {
                    chatErrors[sessionId] = e && e.message ? String(e.message) : String(e);
                }
            } finally {
                delete chatLoading[sessionId];
                delete chatInflight[sessionId];
                const again = reloadAfter || !!chatForceAfter[sessionId];
                delete chatForceAfter[sessionId];
                if (!disposed) {
                    changed.Fire();
                    if (again && sessions.some((session) => session.id === sessionId)) {
                        enqueueChatReport(sessionId, true);
                    }
                }
            }
        })();
        chatInflight[sessionId] = request;
        return request;
    }

    /** Visible chats in the current sort order (preview or all). */
    function visibleSessions() {
        const ordered = sortSessions(sessions, chatSort, chatReports);
        return chatsExpanded ? ordered : ordered.slice(0, CHAT_PREVIEW_LIMIT);
    }

    /** Drop queued report loads that the current sort, expansion and selection no longer need. */
    function pruneChatQueue() {
        const keepAll = chatSort === "tokens" || chatSort === "model";
        const keep = new Set(
            (keepAll ? sessions : visibleSessions()).map((session) => session.id)
        );
        if (selectedSessionId) {
            keep.add(selectedSessionId);
        }
        for (let i = chatQueue.length - 1; i >= 0; i--) {
            const id = chatQueue[i].id;
            if (keep.has(id) || chatInflight[id]) {
                continue;
            }
            chatQueue.splice(i, 1);
            if (!chatReports[id]) {
                delete chatLoading[id];
            }
        }
    }

    function pumpChatQueue() {
        if (disposed) {
            chatQueue.length = 0;
            return;
        }
        while (chatActive < CHAT_REPORT_CONCURRENCY && chatQueue.length > 0) {
            const job = chatQueue.shift();
            if (!job) {
                break;
            }
            if (!job.force && chatReports[job.id]) {
                delete chatLoading[job.id];
                continue;
            }
            chatActive++;
            task.spawn(async () => {
                try {
                    await loadChatReport(job.id, job.force);
                } finally {
                    chatActive--;
                    pumpChatQueue();
                }
            });
        }
    }

    /** @param {string} sessionId @param {boolean} [forceRefresh] */
    function enqueueChatReport(sessionId, forceRefresh = false) {
        if (disposed || !sessionId) {
            return;
        }
        if (!forceRefresh && chatReports[sessionId]) {
            return;
        }
        if (chatInflight[sessionId]) {
            if (forceRefresh) {
                chatForceAfter[sessionId] = true;
            }
            return;
        }
        const queued = chatQueue.find((job) => job.id === sessionId);
        if (queued) {
            if (forceRefresh) {
                queued.force = true;
            }
            return;
        }
        chatQueue.push({ id: sessionId, force: !!forceRefresh });
        if (!chatReports[sessionId] && !chatLoading[sessionId]) {
            chatLoading[sessionId] = true;
            changed.Fire();
        }
        pumpChatQueue();
    }

    /** @param {boolean} [forceRefresh] */
    function loadChatReports(forceRefresh = false) {
        if (disposed) {
            return;
        }
        // Token totals and dominant-model grouping need every chat's report, not just the preview.
        const needsAll = chatSort === "tokens" || chatSort === "model";
        const list = needsAll ? sessions : visibleSessions();
        for (const session of list) {
            enqueueChatReport(session.id, forceRefresh);
        }
    }

    /** @param {string} mode */
    function selectChatSort(mode) {
        if (mode === chatSort || !CHAT_SORTS.some((item) => item.id === mode)) {
            return;
        }
        chatSort = mode;
        pruneChatQueue();
        changed.Fire();
        loadChatReports(false);
    }

    function toggleChats() {
        chatsExpanded = !chatsExpanded;
        pruneChatQueue();
        changed.Fire();
        if (chatsExpanded) {
            loadChatReports(false);
        }
    }

    function refreshAll() {
        load(true);
        loadUsage(selectedRange, true);
        if (analyticsOpen || sessionsLoaded) {
            loadSessions();
        }
        if (analyticsOpen) {
            loadChatReports(true);
            if (selectedSessionId) {
                enqueueChatReport(selectedSessionId, true);
            }
        }
    }

    function openPanel() {
        Layout.OpenPanel("quota");
        refreshAll();
    }

    function toggleAnalytics() {
        analyticsOpen = !analyticsOpen;
        changed.Fire();
        if (analyticsOpen) {
            if (!sessionsLoaded && !sessionsLoading) {
                task.spawn(() => loadSessions());
            } else {
                loadChatReports(false);
            }
            if (!usageReport && !usageLoading && !usageError) {
                task.spawn(() => loadUsage(selectedRange));
            }
        }
    }

    /** @param {string} range */
    function selectRange(range) {
        if (range === selectedRange) {
            return;
        }
        const known = USAGE_RANGES.some((item) => item.id === range);
        if (!known) {
            return;
        }
        selectedRange = range;
        usageReport = null;
        usageError = "";
        changed.Fire();
        task.spawn(() => loadUsage(range));
    }

    /** @param {string} sessionId */
    function selectChat(sessionId) {
        if (selectedSessionId === sessionId) {
            if (!chatReports[sessionId]) {
                enqueueChatReport(sessionId, false);
            }
            return;
        }
        selectedSessionId = sessionId;
        changed.Fire();
        enqueueChatReport(sessionId, false);
    }

    ctx.AddCommand({
        id: "open",
        title: "Quota: subscription limits",
        description: "Open the limits and usage analytics panel",
        keywords: "quota limits subscriptions usage analytics tokens requests cost",
        slash: { name: "quota" },
        run: openPanel,
    });

    /**
     * Analytics card body. Runs inside the panel's memo render.
     * @param {any} view
     */
    function analyticsCard(view) {
        const analytics = usageAnalytics(usageReport);
        const rangeInfo = USAGE_RANGES.find((item) => item.id === selectedRange) || USAGE_RANGES[0];
        /** @type {UiNode[]} */
        const blocks = [
            ui.row({ w: "full", align: "center", gap: 8 }, [
                ui.text("Usage analytics", {
                    size: 12,
                    weight: "semibold",
                    color: "text-strong",
                    grow: 1,
                    minW: 0,
                    noWrap: true,
                    truncate: true,
                }),
                ui.button({
                    key: "quota-analytics-toggle",
                    text: analyticsOpen ? "Hide" : "Show",
                    variant: "ghost",
                    size: "small",
                    onPress: view.Handler(() => {
                        toggleAnalytics();
                    }),
                }),
            ]),
        ];

        if (analytics) {
            blocks.push(
                ui.row({ w: "full", align: "center", gap: 6, wrap: true }, [
                    ui.text(rangeInfo.label, { size: 11, color: "text-faint", noWrap: true }),
                    ui.text(analytics.totals.costText, {
                        size: 11,
                        weight: "semibold",
                        tabular: true,
                        color: "text-strong",
                        noWrap: true,
                    }),
                    ui.text(`${analytics.totals.tokensText} tokens`, {
                        size: 11,
                        color: "text-weak",
                        noWrap: true,
                    }),
                    ui.text(`${analytics.totals.requestsText} requests`, {
                        size: 11,
                        color: "text-weak",
                        noWrap: true,
                    }),
                ])
            );
        } else if (usageLoading) {
            blocks.push(
                ui.row({ w: "full", gap: 8, align: "center", py: 2 }, [
                    ui.loader({ size: 12 }),
                    ui.text("Loading usage…", { size: 12, color: "text-weak" }),
                ])
            );
        } else if (usageError) {
            blocks.push(
                ui.text(`Usage unavailable: ${usageError}`, {
                    size: 11,
                    color: "text-faint",
                    wrap: true,
                })
            );
        }

        if (!analyticsOpen) {
            return ui.col(
                {
                    key: "quota-analytics",
                    w: "full",
                    gap: 6,
                    pad: 12,
                    radius: 8,
                    fill: "surface-1",
                    border: "border-weak",
                    borderWidth: 0.5,
                },
                blocks
            );
        }

        // Range picker
        /** @type {UiNode[]} */
        const chips = [];
        for (const item of USAGE_RANGES) {
            const active = item.id === selectedRange;
            /** @type {any} */
            const props = {
                key: `quota-range-${item.id}`,
                px: 7,
                py: 4,
                radius: 5,
                fill: active ? "accent-subtle" : "surface-2",
                role: "button",
                label: `Usage range: ${item.label}`,
                onPress: view.Handler(() => {
                    selectRange(item.id);
                }),
            };
            chips.push(
                ui.box(props, [
                    ui.text(item.label, {
                        size: 11,
                        weight: active ? "semibold" : "regular",
                        color: active ? "text-strong" : "text-weak",
                        noWrap: true,
                    }),
                ])
            );
        }
        blocks.push(ui.row({ w: "full", align: "center", gap: 4, wrap: true }, chips));

        if (usageLoading && !analytics) {
            blocks.push(
                ui.row({ w: "full", gap: 8, align: "center", py: 2 }, [
                    ui.loader({ size: 12 }),
                    ui.text(`Loading ${rangeInfo.label.toLowerCase()} usage…`, { size: 12, color: "text-weak" }),
                ])
            );
        } else if (usageError && !analytics) {
            blocks.push(
                ui.text(`Usage unavailable: ${usageError}`, {
                    size: 11,
                    color: "text-faint",
                    wrap: true,
                })
            );
        }

        if (analytics) {
            const t = analytics.totals;
            // Headline metrics
            blocks.push(
                ui.row({ w: "full", gap: 8, align: "stretch" }, [
                    metricTile("quota-metric-cost", "API cost", t.costText, "API list-price cost for the selected range"),
                    metricTile("quota-metric-tokens", "Tokens", t.tokensText, "Processed tokens: input, cache and output"),
                ])
            );
            blocks.push(
                ui.row({ w: "full", gap: 8, align: "stretch" }, [
                    metricTile("quota-metric-req", "Requests", t.requestsText, "Completed model requests in the selected range"),
                    metricTile("quota-metric-chats", "Chats", formatNumber(t.sessions, 0), "Conversations active in the selected range"),
                ])
            );
            if (t.tokens > 0) {
                blocks.push(
                    ui.text(
                        `Input ${formatCompact(t.uncachedInput)} · Cache ${formatCompact(t.cachedInput)} · Output ${formatCompact(t.output)}`,
                        { size: 10, color: "text-faint", wrap: true }
                    )
                );
            }
            if (t.unpriced) {
                blocks.push(
                    ui.text(`${t.unpricedPct}% of tokens are unpriced and add no API cost.`, {
                        size: 10,
                        color: "text-faint",
                        wrap: true,
                    })
                );
            }

            // Daily token chart
            const chart = dailyChart(analytics.days, CHART_MAX_BARS, CHART_HEIGHT);
            if (chart.bars.length > 0 && chart.maxTokens > 0) {
                /** @type {UiNode[]} */
                const barNodes = [];
                const fewBars = chart.bars.length < 8;
                const chartGap = chart.bars.length > 60 ? 1 : 2;
                for (const bar of chart.bars) {
                    barNodes.push(
                        ui.box({
                            key: `quota-bar-${bar.date}`,
                            grow: 1,
                            minW: 1,
                            maxW: fewBars ? 28 : undefined,
                            h: bar.h,
                            radius: 1,
                            fill: bar.tokens > 0 ? "accent" : "surface-3",
                            help: `${bar.date}: ${formatCompact(bar.tokens)} tokens · ${formatUsd(bar.costUsd)} API cost`,
                        })
                    );
                }
                const first = chart.bars[0];
                const last = chart.bars[chart.bars.length - 1];
                blocks.push(
                    ui.col({ key: "quota-chart-daily", w: "full", gap: 3 }, [
                        ui.row({ w: "full", align: "center", gap: 6 }, [
                            ui.text("Daily tokens", {
                                size: 11,
                                weight: "semibold",
                                color: "text-weak",
                                grow: 1,
                                minW: 0,
                                noWrap: true,
                            }),
                            ui.text(
                                chart.truncated
                                    ? `last ${chart.bars.length} of ${chart.totalDays} days`
                                    : `max ${formatCompact(chart.maxTokens)}`,
                                { size: 10, color: "text-faint", noWrap: true }
                            ),
                        ]),
                        ui.row(
                            {
                                w: "full",
                                h: CHART_HEIGHT,
                                gap: chartGap,
                                align: "end",
                                justify: fewBars ? "center" : "start",
                            },
                            barNodes
                        ),
                        ui.row(
                            {
                                w: "full",
                                align: "center",
                                justify: first.date === last.date ? "center" : undefined,
                            },
                            first.date === last.date
                                ? [ui.text(shortDate(first.date), { size: 9, color: "text-faint" })]
                                : [
                                      ui.text(shortDate(first.date), { size: 9, color: "text-faint", grow: 1 }),
                                      ui.text(shortDate(last.date), {
                                          size: 9,
                                          color: "text-faint",
                                          textAlign: "end",
                                      }),
                                  ]
                        ),
                    ])
                );
            } else if (analytics.days.length > 0) {
                blocks.push(ui.text("No token activity in this range.", { size: 11, color: "text-faint" }));
            }

            // Model breakdown
            if (analytics.models.length > 0) {
                /** @type {UiNode[]} */
                const modelRows = [
                    ui.row({ w: "full", align: "center", gap: 6 }, [
                        ui.text("Models", {
                            size: 11,
                            weight: "semibold",
                            color: "text-weak",
                            grow: 1,
                            noWrap: true,
                        }),
                        ui.text("tokens · share", { size: 10, color: "text-faint", noWrap: true }),
                    ]),
                ];
                for (const model of analytics.models) {
                    modelRows.push(modelRow(model, "range"));
                }
                blocks.push(ui.col({ key: "quota-models", w: "full", gap: 5 }, modelRows));
            }

            // Provider breakdown
            if (analytics.providers.length > 0) {
                /** @type {UiNode[]} */
                const providerRows = [
                    ui.text("By provider", { size: 11, weight: "semibold", color: "text-weak", noWrap: true }),
                ];
                for (let i = 0; i < analytics.providers.length; i++) {
                    const provider = analytics.providers[i];
                    const fill = PROVIDER_FILLS[i % PROVIDER_FILLS.length];
                    const pct = Math.max(0, Math.min(100, provider.sharePct));
                    const visiblePct = provider.tokens > 0 ? Math.max(pct, 2) : 0;
                    providerRows.push(
                        ui.col(
                            {
                                key: `quota-provider-${provider.id}`,
                                w: "full",
                                gap: 3,
                                help: `${provider.name}: ${provider.tokensText} tokens · ${provider.costText} API cost · ${provider.requests} requests`,
                            },
                            [
                                ui.row({ w: "full", align: "center", gap: 6 }, [
                                    ui.text(provider.name, {
                                        size: 11,
                                        color: "text-base",
                                        grow: 1,
                                        minW: 0,
                                        noWrap: true,
                                        truncate: true,
                                    }),
                                    ui.text(
                                        `${provider.tokensText}${provider.costUsd > 0 ? ` · ${provider.costText}` : ""}`,
                                        {
                                            size: 11,
                                            weight: "semibold",
                                            tabular: true,
                                            color: "text-strong",
                                            noWrap: true,
                                        }
                                    ),
                                ]),
                                ui.box({ w: "full", h: 4, radius: 2, fill: "surface-3", clip: true }, [
                                    ui.box({ w: `${visiblePct}%`, h: 4, radius: 2, fill }),
                                ]),
                            ]
                        )
                    );
                }
                blocks.push(ui.col({ key: "quota-providers", w: "full", gap: 6 }, providerRows));
            }

            // Chats
            const shownSessions = visibleSessions();
            const totalChats = sessions.length;
            const hasHiddenChats = totalChats > CHAT_PREVIEW_LIMIT;
            /** @type {UiNode[]} */
            const chatRows = [
                ui.row({ w: "full", align: "center", gap: 6 }, [
                    ui.text("Chats", {
                        size: 11,
                        weight: "semibold",
                        color: "text-weak",
                        grow: 1,
                        noWrap: true,
                    }),
                    ui.text(`${totalChats} ${totalChats === 1 ? "chat" : "chats"} · all-time`, {
                        size: 10,
                        color: "text-faint",
                        noWrap: true,
                    }),
                ]),
            ];
            if (totalChats > 1) {
                /** @type {UiNode[]} */
                const sortChips = [
                    ui.text("Sort", { size: 10, color: "text-faint", noWrap: true }),
                ];
                for (const item of CHAT_SORTS) {
                    const active = item.id === chatSort;
                    const hint =
                        item.id === "recent"
                            ? "Newest activity first"
                            : item.id === "tokens"
                              ? "Most tokens first"
                              : "Group by main model, busiest first";
                    /** @type {any} */
                    const chipProps = {
                        key: `quota-chat-sort-${item.id}`,
                        px: 6,
                        py: 3,
                        radius: 5,
                        fill: active ? "accent-subtle" : "surface-2",
                        role: "button",
                        label: `Sort chats: ${item.label}`,
                        help: hint,
                        onPress: view.Handler(() => {
                            selectChatSort(item.id);
                        }),
                    };
                    sortChips.push(
                        ui.box(chipProps, [
                            ui.text(item.label, {
                                size: 10,
                                weight: active ? "semibold" : "regular",
                                color: active ? "text-strong" : "text-weak",
                                noWrap: true,
                            }),
                        ])
                    );
                }
                chatRows.push(ui.row({ w: "full", align: "center", gap: 4, wrap: true }, sortChips));
            }
            if (sessionsLoading && sessions.length === 0) {
                chatRows.push(
                    ui.row({ w: "full", gap: 8, align: "center", py: 2 }, [
                        ui.loader({ size: 12 }),
                        ui.text("Loading chats…", { size: 11, color: "text-weak" }),
                    ])
                );
            } else if (sessionsError && sessions.length === 0) {
                chatRows.push(
                    ui.text(`Chats unavailable: ${sessionsError}`, {
                        size: 11,
                        color: "text-faint",
                        wrap: true,
                    })
                );
            } else if (sessions.length === 0) {
                chatRows.push(ui.text("No chats found.", { size: 11, color: "text-faint" }));
            } else {
                let maxChatTokens = 0;
                for (const session of sessions) {
                    const total = chatTokens(session, chatReports[session.id]);
                    if (total > maxChatTokens) {
                        maxChatTokens = total;
                    }
                }
                for (const session of shownSessions) {
                    const selected = session.id === selectedSessionId;
                    const chatInfo = chatReports[session.id];
                    const chatModels = chatInfo ? chatInfo.models : [];
                    const chatTokenCount = chatTokens(session, chatInfo);
                    const chatTokensText = formatCompact(chatTokenCount);
                    const chatCostText = chatInfo ? chatInfo.totals.costText : session.costText;
                    const pct =
                        maxChatTokens > 0 && chatTokenCount > 0
                            ? Math.max(2, Math.min(100, Math.round((chatTokenCount / maxChatTokens) * 100)))
                            : 0;
                    const modelSummary = chatModels.map((model) => `${model.label} ${model.shareText}`).join(" · ");
                    /** @type {any} */
                    const props = {
                        key: `quota-chat-${session.id}`,
                        w: "full",
                        gap: 3,
                        px: 6,
                        py: 4,
                        radius: 5,
                        role: "button",
                        label: `Show usage for ${session.title}`,
                        help: `${session.title}: ${chatTokensText} tokens · ${chatCostText} API cost${modelSummary ? ` · ${modelSummary}` : ""}`,
                        onPress: view.Handler(() => {
                            selectChat(session.id);
                        }),
                    };
                    if (selected) {
                        props.fill = "accent-subtle";
                    }
                    /** @type {UiNode[]} */
                    const rowChildren = [
                        ui.row({ w: "full", align: "center", gap: 6 }, [
                            ui.text(session.title, {
                                size: 11,
                                weight: selected ? "semibold" : "regular",
                                color: selected ? "text-strong" : "text-base",
                                grow: 1,
                                minW: 0,
                                noWrap: true,
                                truncate: true,
                            }),
                            ui.text(`${chatTokensText} tok`, {
                                size: 10,
                                weight: selected ? "semibold" : "regular",
                                tabular: true,
                                color: "text-weak",
                                noWrap: true,
                            }),
                        ]),
                        ui.box({ w: "full", h: 3, radius: 2, fill: "surface-3", clip: true }, [
                            ui.box({
                                w: `${pct}%`,
                                h: 3,
                                radius: 2,
                                fill: selected ? "accent" : "avatar-blue",
                            }),
                        ]),
                    ];
                    if (chatModels.length > 0) {
                        const mixText =
                            chatModels
                                .slice(0, 2)
                                .map((model) => `${model.label} ${model.shareText}`)
                                .join(" · ") + (chatModels.length > 2 ? ` +${chatModels.length - 2}` : "");
                        rowChildren.push(
                            ui.row({ w: "full", gap: 4, align: "center" }, [
                                ui.box({ w: 6, h: 6, radius: 3, fill: modelColor(chatModels[0].id) }),
                                ui.text(mixText, {
                                    size: 10,
                                    color: "text-faint",
                                    grow: 1,
                                    minW: 0,
                                    noWrap: true,
                                    truncate: true,
                                }),
                            ])
                        );
                    } else if (chatLoading[session.id]) {
                        rowChildren.push(
                            ui.row({ w: "full", gap: 5, align: "center" }, [
                                ui.loader({ size: 9 }),
                                ui.text("Loading models…", { size: 10, color: "text-faint", noWrap: true }),
                            ])
                        );
                    } else if (chatErrors[session.id]) {
                        rowChildren.push(
                            ui.text(`Models unavailable: ${chatErrors[session.id]}`, {
                                size: 10,
                                color: "text-faint",
                                noWrap: true,
                                truncate: true,
                            })
                        );
                    }
                    chatRows.push(ui.col(props, rowChildren));
                }
                if (hasHiddenChats) {
                    chatRows.push(
                        ui.row({ w: "full", justify: "center", pt: 2 }, [
                            ui.button({
                                key: "quota-chats-toggle",
                                text: chatsExpanded
                                    ? `Show recent ${CHAT_PREVIEW_LIMIT}`
                                    : `Show all ${totalChats} chats`,
                                variant: "ghost",
                                size: "small",
                                onPress: view.Handler(() => {
                                    toggleChats();
                                }),
                            }),
                        ])
                    );
                }
            }
            blocks.push(ui.col({ key: "quota-chats", w: "full", gap: 4 }, chatRows));

            // Selected chat detail
            if (selectedSessionId) {
                const selectedSession = sessions.find((item) => item.id === selectedSessionId);
                const detail = chatReports[selectedSessionId];
                const detailLoading = !!chatLoading[selectedSessionId];
                const detailError = chatErrors[selectedSessionId] || "";
                /** @type {UiNode[]} */
                const detailRows = [
                    ui.row({ w: "full", align: "center", gap: 6 }, [
                        ui.text(selectedSession ? selectedSession.title : "Chat detail", {
                            size: 11,
                            weight: "semibold",
                            color: "text-strong",
                            grow: 1,
                            minW: 0,
                            noWrap: true,
                            truncate: true,
                        }),
                        ui.text("all-time", { size: 10, color: "text-faint", noWrap: true }),
                    ]),
                ];
                if (detailLoading && !detail) {
                    detailRows.push(
                        ui.row({ w: "full", gap: 8, align: "center", py: 2 }, [
                            ui.loader({ size: 12 }),
                            ui.text("Loading chat usage…", { size: 11, color: "text-weak" }),
                        ])
                    );
                } else if (detailError && !detail) {
                    detailRows.push(
                        ui.text(`Chat usage unavailable: ${detailError}`, {
                            size: 11,
                            color: "text-faint",
                            wrap: true,
                        })
                    );
                }
                if (detail) {
                    detailRows.push(
                        ui.row({ w: "full", gap: 6, align: "stretch" }, [
                            metricTile("quota-chat-tok", "Tokens", detail.totals.tokensText, "Processed tokens in this chat"),
                            metricTile("quota-chat-req", "Requests", detail.totals.requestsText, "Requests in this chat"),
                            metricTile("quota-chat-cost", "API cost", detail.totals.costText, "API list-price cost in this chat"),
                        ])
                    );
                    if (detail.models.length > 0) {
                        detailRows.push(
                            ui.row({ w: "full", align: "center", gap: 6 }, [
                                ui.text("Models", {
                                    size: 11,
                                    weight: "semibold",
                                    color: "text-weak",
                                    grow: 1,
                                    noWrap: true,
                                }),
                                ui.text("tokens · share", { size: 10, color: "text-faint", noWrap: true }),
                            ])
                        );
                        for (const model of detail.models) {
                            detailRows.push(modelRow(model, "chat-detail"));
                        }
                    } else {
                        detailRows.push(
                            ui.text("No model usage recorded in this chat.", {
                                size: 10,
                                color: "text-faint",
                                wrap: true,
                            })
                        );
                    }
                    if (detail.totals.unpriced) {
                        detailRows.push(
                            ui.text(`${detail.totals.unpricedPct}% of tokens are unpriced.`, {
                                size: 10,
                                color: "text-faint",
                                wrap: true,
                            })
                        );
                    }
                }
                blocks.push(
                    ui.col(
                        {
                            key: "quota-chat-detail",
                            w: "full",
                            gap: 6,
                            pad: 8,
                            radius: 6,
                            fill: "surface-2",
                        },
                        detailRows
                    )
                );
            }
        }

        return ui.col(
            {
                key: "quota-analytics",
                w: "full",
                gap: 10,
                pad: 12,
                radius: 8,
                fill: "surface-1",
                border: "border-weak",
                borderWidth: 0.5,
            },
            blocks
        );
    }

    ctx.AddPanel({
        id: "quota",
        title: "Limits",
        description: "Subscription quotas, balances, usage analytics and charts",
        icon: "window-analytics",
        order: 30,
        width: 320,
        mobile: {
            title: "Limits",
            order: 30,
            kind: "drawer",
            icon: "window-analytics",
            cached: true,
        },
        render: (view, props) => {
            const compactPanel = typeof props.width === "number" && props.width > 0 && props.width < 300;
            const panelHeight =
                typeof props.height === "number" && props.height > 0 ? Math.max(0, Math.floor(props.height - 1)) : 0;
            const version = [
                changed.Version(),
                snapshot ? snapshot.revision : "none",
                busy ? 1 : 0,
                error,
                updatedAt,
                selectedRange,
                analyticsOpen ? 1 : 0,
                chatsExpanded ? 1 : 0,
                chatSort,
                usageLoading ? 1 : 0,
                usageError,
                usageReport ? usageReport.generatedAtMs : "none",
                usageReport ? usageReport.range : "none",
                sessionsLoading ? 1 : 0,
                sessionsError,
                sessions.map((s) => `${s.id}:${s.updatedAt}:${s.tokens}`).join(","),
                selectedSessionId || "none",
                chatLoading[selectedSessionId] ? 1 : 0,
                chatErrors[selectedSessionId] || "",
                chatReports[selectedSessionId] ? chatReports[selectedSessionId].generatedAtMs : "none",
                compactPanel ? 1 : 0,
                panelHeight,
                Theme.Current().id,
            ].join(":");
            const pad = compactPanel ? 12 : 16;
            return ui.col(
                {
                    key: "quota-panel-scroll",
                    w: "full",
                    maxH: panelHeight > 0 ? panelHeight : undefined,
                    scrollY: true,
                    pad,
                    gap: 12,
                },
                [
                    view.Memo("quota-panel", version, () => {
                        const groups = collectGroups(snapshot);
                        const header = ui.row({ w: "full", align: "center", gap: 8 }, [
                            ui.text("Subscription limits", {
                                size: 14,
                                weight: "semibold",
                                color: "text-strong",
                                grow: 1,
                                minW: 0,
                                noWrap: true,
                                truncate: true,
                            }),
                            ui.button({
                                key: "quota-refresh",
                                text: busy ? "Refreshing…" : "Refresh",
                                variant: "ghost",
                                size: "small",
                                loading: busy,
                                onPress: view.Handler(() => {
                                    refreshAll();
                                }),
                            }),
                        ]);

                        const meta = ui.row({ w: "full", align: "center", gap: 8 }, [
                            ui.text(updatedAt ? `Updated at ${localTime(updatedAt)}` : "Waiting for data", {
                                size: 11,
                                color: "text-faint",
                                grow: 1,
                                minW: 0,
                                noWrap: true,
                                truncate: true,
                            }),
                            ui.text("auto-refresh · 30s", {
                                size: 11,
                                color: "text-faint",
                                noWrap: true,
                            }),
                        ]);

                        /** @type {UiNode[]} */
                        const blocks = [header, meta];
                        if (error) {
                            blocks.push(
                                ui.col(
                                    {
                                        key: "quota-error",
                                        w: "full",
                                        gap: 3,
                                        pad: 10,
                                        radius: 6,
                                        fill: "status-danger-bg",
                                        border: "status-danger",
                                        borderWidth: 0.5,
                                    },
                                    [
                                        ui.text("Couldn't refresh limits", {
                                            size: 12,
                                            weight: "semibold",
                                            color: "status-danger-strong",
                                        }),
                                        ui.text(error, {
                                            size: 11,
                                            color: "status-danger-strong",
                                            wrap: true,
                                        }),
                                    ]
                                )
                            );
                        }
                        if (groups.length === 0 && !error) {
                            const loading = busy || snapshot == null;
                            /** @type {UiNode[]} */
                            const loadingChildren = [];
                            if (loading) {
                                loadingChildren.push(ui.loader({ key: "quota-loader", size: 14 }));
                            }
                            loadingChildren.push(
                                ui.text(loading ? "Loading limits…" : "No limits reported yet.", {
                                    size: 13,
                                    color: "text-weak",
                                })
                            );
                            blocks.push(ui.row({ w: "full", gap: 8, align: "center", py: 8 }, loadingChildren));
                        }

                        for (const group of groups) {
                            const worst = worstPct(group.rows);
                            /** @type {UiNode[]} */
                            const groupHeader = [];
                            if (worst != null) {
                                groupHeader.push(
                                    ui.box({
                                        key: `quota-dot-${group.id}`,
                                        w: 7,
                                        h: 7,
                                        radius: 3.5,
                                        fill: tone(worst),
                                    })
                                );
                            }
                            groupHeader.push(
                                ui.text(group.label, {
                                    size: 12,
                                    weight: "semibold",
                                    color: "text-strong",
                                    grow: 1,
                                    minW: 0,
                                    noWrap: true,
                                    truncate: true,
                                })
                            );
                            if (group.accounts.length > 0) {
                                groupHeader.push(
                                    ui.text(group.accounts.join(", "), {
                                        size: 10,
                                        color: "text-faint",
                                        noWrap: true,
                                        truncate: true,
                                        maxW: 135,
                                    })
                                );
                            }
                            /** @type {UiNode[]} */
                            const rows = [ui.row({ w: "full", align: "center", gap: 6 }, groupHeader)];
                            for (const row of group.rows) {
                                const valueColor = row.pct != null ? tone(row.pct) : "text-strong";
                                rows.push(
                                    ui.row({ w: "full", align: "center", gap: 8 }, [
                                        ui.text(row.label, {
                                            size: 13,
                                            color: "text-strong",
                                            grow: 1,
                                            minW: 0,
                                            noWrap: true,
                                            truncate: true,
                                        }),
                                        ui.text(row.valueText, {
                                            size: 13,
                                            weight: "semibold",
                                            tabular: row.pct != null,
                                            color: valueColor,
                                            noWrap: true,
                                        }),
                                    ])
                                );
                                if (row.pct != null) {
                                    rows.push(
                                        ui.box(panelTrack, [
                                            ui.box({
                                                w: `${row.pct}%`,
                                                h: 8,
                                                radius: 4,
                                                fill: tone(row.pct),
                                            }),
                                        ])
                                    );
                                }
                                if (row.secondary) {
                                    rows.push(ui.text(row.secondary, { size: 11, color: "text-faint" }));
                                }
                                if (row.resetsAt) {
                                    const reset = resetLabel(row.resetsAt);
                                    if (reset) {
                                        rows.push(ui.text(reset, { size: 11, color: "text-faint" }));
                                    }
                                }
                            }
                            blocks.push(
                                ui.col(
                                    {
                                        key: `quota-group-${group.id}`,
                                        w: "full",
                                        gap: 6,
                                        pad: 12,
                                        radius: 8,
                                        fill: "surface-1",
                                        border: "border-weak",
                                        borderWidth: 0.5,
                                    },
                                    rows
                                )
                            );
                        }

                        blocks.push(analyticsCard(view));

                        return ui.col({ key: "quota-panel-content", w: "full", gap: 12 }, blocks);
                    }),
                ]
            );
        },
    });

    ctx.AddSlot({
        id: "strip",
        at: "window.bottom",
        render: (view, props) => {
            const mode = stripMode(props && props.width);
            const version = `${changed.Version()}:${snapshot ? snapshot.revision : "none"}:${busy ? 1 : 0}:${Theme.Current().id}:${mode}`;
            return view.Memo("quota-strip", version, () => {
                const groups = collectGroups(snapshot);
                if (groups.length === 0) {
                    return null;
                }
                const wide = mode === "wide";
                const medium = mode === "medium";
                const compact = mode === "compact";
                const barW = wide ? 36 : medium ? 30 : 24;
                const showLabels = !compact;
                /** @type {UiNode[]} */
                const parts = [];
                if (wide) {
                    parts.push(
                        ui.text("Limits", {
                            size: 11,
                            weight: "semibold",
                            color: "text-weak",
                            noWrap: true,
                        })
                    );
                }
                for (const group of groups) {
                    /** @type {UiNode[]} */
                    const items = [
                        ui.text(group.label, {
                            size: 11,
                            weight: "semibold",
                            color: "text-weak",
                            noWrap: true,
                            truncate: true,
                            maxW: compact ? 96 : 130,
                        }),
                    ];
                    for (const row of group.rows) {
                        items.push(
                            stripItem(row, {
                                barW,
                                showLabel: showLabels,
                                compact,
                                groupLabel: group.label,
                            })
                        );
                    }
                    parts.push(
                        ui.row(
                            {
                                key: `quota-strip-${group.id}`,
                                gap: showLabels ? 8 : 6,
                                align: "center",
                                px: showLabels ? 8 : 6,
                                py: 3,
                                radius: 6,
                                fill: "surface-1",
                                border: "border-weak",
                                borderWidth: 0.5,
                            },
                            items
                        )
                    );
                }
                /** @type {UiNode[]} */
                const outerChildren = [
                    ui.row(
                        {
                            key: "quota-strip-items",
                            grow: 1,
                            minW: 0,
                            gap: wide ? 8 : 6,
                            align: "center",
                            wrap: true,
                        },
                        parts
                    ),
                ];
                if (wide) {
                    if (busy) {
                        outerChildren.push(
                            ui.row({ key: "quota-strip-busy", gap: 5, align: "center" }, [
                                ui.loader({ size: 11 }),
                                ui.text("refreshing…", { size: 11, color: "text-faint", noWrap: true }),
                            ])
                        );
                    } else {
                        outerChildren.push(
                            ui.text("Details", {
                                key: "quota-strip-more",
                                size: 11,
                                color: "text-faint",
                                noWrap: true,
                            })
                        );
                    }
                } else if (busy) {
                    outerChildren.push(ui.loader({ key: "quota-strip-loader", size: 11 }));
                }
                return ui.row(
                    {
                        w: "full",
                        minH: 30,
                        px: compact ? 10 : 12,
                        py: 4,
                        gap: 10,
                        align: "center",
                        fill: "bg-weak",
                        role: "button",
                        label: "Subscription limits and usage — open panel",
                        help: "Show limits, balances, usage analytics and charts",
                        onPress: view.Handler(() => {
                            openPanel();
                        }),
                    },
                    outerChildren
                );
            });
        },
    });

    function poll() {
        if (disposed) {
            return;
        }
        load(false);
        if (analyticsOpen) {
            loadUsage(selectedRange, false);
            loadSessions();
        }
        pollTimer = setTimeout(poll, POLL_MS);
    }

    ctx.Disposing.Connect(() => {
        disposed = true;
        if (retryTimer != null) {
            clearTimeout(retryTimer);
            retryTimer = null;
        }
        if (pollTimer != null) {
            clearTimeout(pollTimer);
            pollTimer = null;
        }
    });

    task.spawn(() => load(true));
    task.spawn(() => loadUsage(DEFAULT_USAGE_RANGE));
    task.spawn(() => loadSessions());
    task.spawn(async () => {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        poll();
    });
});
