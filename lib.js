// Pure helpers for Quota for Rune. Nothing here talks to the host, so it can be tested with Node.

const RPC_ID = "slkiser.opencode-quota";

const THRESHOLDS = Object.freeze({ danger: 20, warning: 50 });

const STRIP_BREAKPOINTS = Object.freeze({ compact: 620, wide: 900 });

const DEFAULT_USAGE_RANGE = "today";
const USAGE_RANGES = Object.freeze([
    { id: "today", label: "Today" },
    { id: "7d", label: "7d" },
    { id: "30d", label: "30d" },
    { id: "90d", label: "90d" },
    { id: "all", label: "All" },
]);

/** @param {unknown} value @returns {number | null} */
function asNumber(value) {
    if (typeof value === "number") {
        return Number.isFinite(value) ? value : null;
    }
    if (typeof value === "string" && value.trim() !== "") {
        const n = Number(value);
        return Number.isFinite(n) ? n : null;
    }
    return null;
}

/** @param {unknown} value @returns {number | null} */
function asPercent(value) {
    const n = asNumber(value);
    if (n == null) {
        return null;
    }
    return Math.max(0, Math.min(100, n));
}

/** @param {any} amount */
function decimalOf(amount) {
    if (!amount || typeof amount !== "object") {
        return null;
    }
    return asNumber(amount.decimal);
}

/**
 * @param {number} value
 * @param {number} [maxFractionDigits]
 * @param {boolean} [keepTrailingZeros]
 */
function formatNumber(value, maxFractionDigits = 2, keepTrailingZeros = false) {
    if (!Number.isFinite(value)) {
        return "";
    }
    const negative = value < 0;
    const factor = Math.pow(10, maxFractionDigits);
    const rounded = Math.round((Math.abs(value) + Number.EPSILON) * factor) / factor;
    const fixed = rounded.toFixed(maxFractionDigits);
    const parts = fixed.split(".");
    const intPart = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    const fracPart = keepTrailingZeros ? parts[1] || "" : (parts[1] || "").replace(/0+$/, "");
    const body = fracPart ? `${intPart}.${fracPart}` : intPart;
    return negative && rounded !== 0 ? `-${body}` : body;
}

/** @param {number} value */
function formatCompact(value) {
    const n = asNumber(value);
    if (n == null) {
        return "";
    }
    const abs = Math.abs(n);
    // Promote before rounding would print "1000K" / "1000M".
    if (abs >= 999.95e6) {
        return `${formatNumber(n / 1e9, 1)}B`;
    }
    if (abs >= 999.95e3) {
        return `${formatNumber(n / 1e6, 1)}M`;
    }
    if (abs >= 999.95) {
        return `${formatNumber(n / 1e3, 1)}K`;
    }
    return formatNumber(n, 0);
}

/** @param {number} value */
function formatUsd(value) {
    const n = asNumber(value);
    if (n == null) {
        return "";
    }
    const digits = n !== 0 && Math.abs(n) < 0.01 ? 4 : 2;
    return `$${formatNumber(n, digits, true)}`;
}

/** @param {unknown} pct @returns {string} */
function formatShare(pct) {
    const n = asNumber(pct);
    if (n == null) {
        return "";
    }
    const clamped = Math.max(0, Math.min(100, n));
    if (clamped === 0) {
        return "0%";
    }
    if (clamped < 0.1) {
        return "<0.1%";
    }
    const rounded = Math.round(clamped * 10) / 10;
    return Number.isInteger(rounded) ? `${rounded.toFixed(0)}%` : `${rounded.toFixed(1)}%`;
}

/** @param {any} amount */
function formatAmount(amount) {
    if (!amount || typeof amount !== "object") {
        return "";
    }
    const n = decimalOf(amount);
    if (n == null) {
        return "";
    }
    const unit = amount.unit;
    const digits = n !== 0 && Math.abs(n) < 1 ? 4 : 2;
    const num = formatNumber(n, digits);
    if (unit && typeof unit === "object") {
        if (unit.kind === "currency") {
            const code = String(unit.code || "").toUpperCase();
            const symbols = { USD: "$", EUR: "€", GBP: "£", JPY: "¥" };
            if (symbols[code]) {
                return `${symbols[code]}${formatNumber(n, code === "JPY" ? 0 : digits, true)}`;
            }
            return code ? `${formatNumber(n, digits, true)} ${code}` : formatNumber(n, digits, true);
        }
        if (unit.kind === "count") {
            const name = String(unit.unit || "");
            return name ? `${num} ${name}` : num;
        }
        if (unit.kind === "custom") {
            return `${String(unit.symbol || "")}${num}`;
        }
    }
    return num;
}

/**
 * Turn a quota snapshot into provider groups and normalized rows.
 * Supports quota/budget percentages plus balance, usage and status rows reported by
 * @slkiser/opencode-quota.
 * @param {any} snapshot
 */
function collectGroups(snapshot) {
    const groups = [];
    const providers = snapshot && Array.isArray(snapshot.providers) ? snapshot.providers : [];
    for (const provider of providers) {
        if (!provider || typeof provider !== "object") {
            continue;
        }
        /** @type {{ id: string, label: string, kind: string, pct: number | null, valueText: string, secondary: string, resetsAt?: string, account?: string }[]} */
        const rows = [];
        const sourceRows = Array.isArray(provider.rows) ? provider.rows : [];
        for (let i = 0; i < sourceRows.length; i++) {
            const row = sourceRows[i];
            if (!row || typeof row !== "object") {
                continue;
            }
            const kind = typeof row.type === "string" && row.type ? row.type : "quota";
            let pct = asPercent(row.percentRemaining);
            if (pct == null) {
                const usedPct = asPercent(row.percentUsed);
                if (usedPct != null) {
                    pct = 100 - usedPct;
                }
            }
            const limit = decimalOf(row.limit);
            const remaining = decimalOf(row.remaining);
            const used = decimalOf(row.used);
            if (pct == null && limit != null && limit > 0) {
                if (remaining != null) {
                    pct = Math.max(0, Math.min(100, (100 * remaining) / limit));
                } else if (used != null) {
                    pct = Math.max(0, Math.min(100, 100 - (100 * used) / limit));
                }
            }

            const remainingText = formatAmount(row.remaining);
            const amountText = formatAmount(row.amount);
            const usedText = formatAmount(row.used);
            const limitText = formatAmount(row.limit);
            const text = typeof row.text === "string" ? row.text.trim() : "";
            const hasFlag = typeof row.flag === "boolean";
            const percentText = pct != null ? `${Math.round(pct)}%` : "";

            let valueText = "";
            if (kind === "quota" || kind === "budget") {
                valueText = percentText || remainingText || amountText || usedText || text;
            } else if (kind === "balance") {
                valueText = remainingText || amountText || text || percentText;
            } else if (kind === "usage") {
                valueText = amountText || usedText || remainingText || text || percentText;
            } else {
                valueText = text || (hasFlag ? (row.flag ? "Yes" : "No") : "") || amountText || percentText;
            }
            if (!valueText) {
                continue;
            }

            let secondary = "";
            if (limitText && usedText && kind !== "quota" && kind !== "budget") {
                secondary = `Used ${usedText} of ${limitText}`;
            } else if (limitText && usedText && pct == null) {
                secondary = `Used ${usedText} of ${limitText}`;
            } else if (limitText && (kind === "balance" || kind === "usage")) {
                secondary = `Limit ${limitText}`;
            } else if (limitText && !percentText) {
                secondary = `Limit ${limitText}`;
            }

            const label = String(row.label || row.window || "Limit");
            rows.push({
                id: String(row.id || `${provider.providerId || "provider"}.${label}.${i}`),
                label,
                kind,
                pct,
                valueText,
                secondary,
                resetsAt: typeof row.resetsAt === "string" ? row.resetsAt : undefined,
                account: typeof row.account === "string" && row.account.trim() ? row.account.trim() : undefined,
            });
        }
        if (rows.length === 0) {
            continue;
        }
        const accounts = [];
        for (const row of rows) {
            if (row.account && !accounts.includes(row.account)) {
                accounts.push(row.account);
            }
        }
        groups.push({
            id: String(provider.providerId || provider.label || groups.length),
            label: String(provider.label || provider.providerId || "Provider"),
            accounts,
            rows,
        });
    }
    return groups;
}

/** @param {number} pct */
function tone(pct) {
    if (pct <= THRESHOLDS.danger) {
        return "status-danger";
    }
    if (pct <= THRESHOLDS.warning) {
        return "status-warning";
    }
    return "status-success";
}

/**
 * Lowest remaining percentage in a provider's rows, or null when no row has a percentage.
 * @param {{ pct: number | null }[]} rows
 */
function worstPct(rows) {
    let min = null;
    for (const row of rows) {
        if (typeof row.pct === "number" && (min == null || row.pct < min)) {
            min = row.pct;
        }
    }
    return min;
}

/** @param {unknown} label */
function shortLabel(label) {
    const s = String(label == null ? "" : label).trim();
    const key = s.toLowerCase().replace(/\s+/g, " ");
    if (key === "5h" || key === "5 h" || key === "5-hour" || key === "5 hour" || key === "5 hours") {
        return "5h";
    }
    if (key === "weekly" || key === "week" || key === "7d" || key === "7 d") {
        return "wk";
    }
    if (key === "monthly" || key === "month" || key === "30d" || key === "30 d") {
        return "mo";
    }
    if (key === "daily" || key === "day") {
        return "day";
    }
    if (s.length > 12) {
        return `${s.slice(0, 11)}…`;
    }
    return s || "Limit";
}

/**
 * Human-readable time until a quota resets.
 * @param {string | undefined} iso
 * @param {number} [now]
 */
function resetLabel(iso, now = Date.now()) {
    if (!iso) {
        return "";
    }
    const at = Date.parse(iso);
    if (!Number.isFinite(at)) {
        return "";
    }
    const ms = at - now;
    if (ms <= 0) {
        return "resets soon";
    }
    const totalMin = Math.round(ms / 60000);
    const days = Math.floor(totalMin / 1440);
    const hours = Math.floor((totalMin % 1440) / 60);
    const mins = totalMin % 60;
    if (days > 0) {
        return `resets in ${days}d ${hours}h`;
    }
    if (hours > 0) {
        return `resets in ${hours}h ${mins}m`;
    }
    return `resets in ${Math.max(1, mins)}m`;
}

/** @param {number} ms */
function clockLabel(ms) {
    if (!Number.isFinite(ms)) {
        return "";
    }
    const d = new Date(ms);
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${hh}:${mm}`;
}

/**
 * Tooltip text for one limit in the bottom strip.
 * @param {string} groupLabel
 * @param {{ label: string, pct: number | null, valueText: string, resetsAt?: string }} row
 * @param {number} [now]
 */
function itemHelp(groupLabel, row, now = Date.now()) {
    let value = row.valueText;
    if (typeof row.pct === "number" && (row.kind === undefined || row.kind === "quota" || row.kind === "budget")) {
        value = `${Math.round(row.pct)}% left`;
    }
    let text = `${groupLabel} · ${row.label}: ${value}`;
    const reset = resetLabel(row.resetsAt, now);
    if (reset) {
        text += ` · ${reset}`;
    }
    return text;
}

/** @param {any} report */
function usageSummary(report) {
    if (!report || typeof report !== "object") {
        return null;
    }
    const totals = report.totals;
    if (!totals || typeof totals !== "object") {
        return null;
    }
    const tokens = totals.tokens && typeof totals.tokens === "object" ? totals.tokens : {};
    const processed = asNumber(tokens.processed) || 0;
    const requests = asNumber(totals.requests) || 0;
    const costUsd = asNumber(totals.costUsd) || 0;
    const unpricedTokens = asNumber(totals.unpricedTokens) || 0;
    return {
        tokensText: formatCompact(processed),
        requestsText: formatNumber(requests, 0),
        costText: formatUsd(costUsd),
        unpriced: unpricedTokens > 0,
    };
}

/**
 * Normalize an OpenCode Quota usage report for the analytics UI.
 * @param {any} report
 */
function usageAnalytics(report) {
    if (!report || typeof report !== "object") {
        return null;
    }
    const totals = report.totals;
    if (!totals || typeof totals !== "object") {
        return null;
    }
    const tokens = totals.tokens && typeof totals.tokens === "object" ? totals.tokens : {};
    const processed = asNumber(tokens.processed) || 0;
    const cachedInput = asNumber(tokens.cachedInput) || 0;
    const uncachedInput = asNumber(tokens.uncachedInput) || 0;
    const output = asNumber(tokens.output) || 0;
    const requests = asNumber(totals.requests) || 0;
    const costUsd = asNumber(totals.costUsd) || 0;
    const sessions = asNumber(totals.sessions) || 0;
    const unpricedTokens = asNumber(totals.unpricedTokens) || 0;
    const unpricedShare = asNumber(totals.unpricedShare) || 0;
    const providerNames =
        report.providerNames && typeof report.providerNames === "object" ? report.providerNames : {};

    const providers = [];
    for (const provider of Array.isArray(report.providers) ? report.providers : []) {
        if (!provider || typeof provider !== "object") {
            continue;
        }
        const id = String(provider.providerID || `provider-${providers.length}`);
        const providerTokens = asNumber(provider.tokens) || 0;
        const providerCost = asNumber(provider.costUsd) || 0;
        const rawProviderShare = asNumber(provider.tokenShare);
        const share =
            rawProviderShare != null ? rawProviderShare : processed > 0 ? providerTokens / processed : 0;
        providers.push({
            id,
            name: String(providerNames[id] || id),
            tokens: providerTokens,
            tokensText: formatCompact(providerTokens),
            costUsd: providerCost,
            costText: formatUsd(providerCost),
            requests: asNumber(provider.requests) || 0,
            sharePct: Math.max(0, Math.min(100, share * 100)),
        });
    }

    const models = [];
    for (const model of Array.isArray(report.models) ? report.models : []) {
        if (!model || typeof model !== "object") {
            continue;
        }
        const modelTokens = asNumber(model.tokens) || 0;
        if (modelTokens <= 0) {
            continue;
        }
        const modelCost = asNumber(model.costUsd) || 0;
        const providerID = String(model.providerID || "unknown");
        const modelID = String(model.modelID || "unknown");
        const providerName = String(providerNames[providerID] || providerID);
        const rawShare = asNumber(model.tokenShare);
        const sharePct = Math.max(
            0,
            Math.min(100, rawShare != null ? rawShare * 100 : processed > 0 ? (modelTokens / processed) * 100 : 0)
        );
        const rawCostShare = asNumber(model.costShare);
        const costSharePct = Math.max(0, Math.min(100, rawCostShare != null ? rawCostShare * 100 : 0));
        const bt = model.tokensByType && typeof model.tokensByType === "object" ? model.tokensByType : null;
        const inputTokens = bt ? asNumber(bt.input) || 0 : 0;
        const cacheTokens = bt ? (asNumber(bt.cacheRead) || 0) + (asNumber(bt.cacheWrite) || 0) : 0;
        const outputTokens = bt ? asNumber(bt.output) || 0 : 0;
        const breakdownText =
            inputTokens + cacheTokens + outputTokens > 0
                ? `In ${formatCompact(inputTokens)} · Cache ${formatCompact(cacheTokens)} · Out ${formatCompact(outputTokens)}`
                : "";
        const unpricedTokens = asNumber(model.unpricedTokens) || 0;
        models.push({
            id: `${providerID}/${modelID}`,
            providerID,
            providerName,
            modelID,
            label: modelID,
            tokens: modelTokens,
            tokensText: formatCompact(modelTokens),
            sharePct,
            shareText: formatShare(sharePct),
            costUsd: modelCost,
            costText: formatUsd(modelCost),
            costSharePct,
            priced: model.priced === true || modelCost > 0,
            unpricedTokens,
            unpricedText: formatCompact(unpricedTokens),
            breakdownText,
        });
    }
    models.sort((a, b) => b.tokens - a.tokens || b.costUsd - a.costUsd || a.id.localeCompare(b.id));
    const modelIdCounts = Object.create(null);
    for (const model of models) {
        modelIdCounts[model.modelID] = (modelIdCounts[model.modelID] || 0) + 1;
    }
    for (const model of models) {
        if (modelIdCounts[model.modelID] > 1) {
            model.label = `${model.providerName} / ${model.modelID}`;
        }
    }

    const days = [];
    for (const day of Array.isArray(report.days) ? report.days : []) {
        if (!day || typeof day !== "object" || typeof day.date !== "string") {
            continue;
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day.date)) {
            continue;
        }
        days.push({
            date: day.date,
            tokens: asNumber(day.tokens) || 0,
            costUsd: asNumber(day.costUsd) || 0,
        });
    }
    days.sort((a, b) => a.date.localeCompare(b.date));

    return {
        range: typeof report.range === "string" ? report.range : "",
        generatedAtMs: asNumber(report.generatedAtMs) || 0,
        totals: {
            costUsd,
            costText: formatUsd(costUsd),
            tokens: processed,
            tokensText: formatCompact(processed),
            uncachedInput,
            cachedInput,
            output,
            requests,
            requestsText: formatNumber(requests, 0),
            sessions,
            unpricedTokens,
            unpricedText: formatCompact(unpricedTokens),
            unpriced: unpricedTokens > 0,
            unpricedPct: Math.round(unpricedShare * 100),
        },
        providers,
        models,
        days,
    };
}

/** @param {any} tokens */
function sessionProcessedTokens(tokens) {
    if (!tokens || typeof tokens !== "object") {
        return 0;
    }
    const cache = tokens.cache && typeof tokens.cache === "object" ? tokens.cache : {};
    const input = asNumber(tokens.input) || 0;
    const output = asNumber(tokens.output) || 0;
    const reasoning = asNumber(tokens.reasoning) || 0;
    const read = asNumber(cache.read) || 0;
    const write = asNumber(cache.write) || 0;
    return input + output + reasoning + read + write;
}

/**
 * Pick the most recently active chats from OpenCode's local session list.
 * @param {any[]} items
 * @param {number} [limit]
 */
function normalizeSessions(items, limit = 8) {
    const out = [];
    for (const session of Array.isArray(items) ? items : []) {
        if (!session || typeof session !== "object" || typeof session.id !== "string" || !session.id) {
            continue;
        }
        const time = session.time && typeof session.time === "object" ? session.time : {};
        const tokens = sessionProcessedTokens(session.tokens);
        const costUsd = asNumber(session.cost) || 0;
        const updatedAt = asNumber(time.updated) || asNumber(time.created) || 0;
        const title = typeof session.title === "string" && session.title.trim() ? session.title.trim() : "Untitled chat";
        const model = session.model && typeof session.model === "object" && session.model.id ? String(session.model.id) : "";
        const directory =
            session.location && typeof session.location.directory === "string" ? session.location.directory : "";
        out.push({
            id: session.id,
            title,
            tokens,
            tokensText: formatCompact(tokens),
            costUsd,
            costText: formatUsd(costUsd),
            updatedAt,
            model,
            directory,
        });
    }
    out.sort((a, b) => b.updatedAt - a.updatedAt);
    return limit > 0 ? out.slice(0, limit) : out;
}

const CHAT_SORTS = Object.freeze([
    { id: "recent", label: "Recent" },
    { id: "tokens", label: "Tokens" },
    { id: "model", label: "Model" },
]);

/**
 * Processed tokens for a chat. The session list counters can lag behind usage reports, so prefer
 * the report total once it is loaded and fall back to the session total while it loads.
 * @param {any} session
 * @param {any} [report] normalized usageAnalytics report or raw quota usage report
 */
function chatTokens(session, report) {
    const total = report && report.totals ? report.totals.tokens : null;
    const reported = total && typeof total === "object" ? asNumber(total.processed) : asNumber(total);
    if (reported != null) {
        return Math.max(0, reported);
    }
    return Math.max(0, Number(session && session.tokens) || 0);
}

/** Dominant model of a chat: top model in its usage report, else the session's current model. */
function primaryChatModel(session, report) {
    const top = report && Array.isArray(report.models) && report.models.length > 0 ? report.models[0] : null;
    if (top && top.id) {
        return { key: String(top.id), label: String(top.label || top.modelID || top.id) };
    }
    const raw = session && typeof session.model === "string" ? session.model.trim() : "";
    return raw ? { key: `raw:${raw}`, label: raw } : { key: "", label: "" };
}

/**
 * Order chats for the panel. `reports` maps session id to a normalized usageAnalytics report.
 * - recent: newest activity first
 * - tokens: most processed tokens first (report total when loaded, else session total)
 * - model: groups by dominant model (busiest model group first), then tokens inside the group
 * @param {any[]} sessions
 * @param {"recent"|"tokens"|"model"} [mode]
 * @param {Record<string, any>} [reports]
 */
function sortSessions(sessions, mode = "recent", reports = {}) {
    const list = Array.isArray(sessions) ? sessions.slice() : [];
    const reportOf = (session) => (reports && reports[session.id]) || null;
    const tokensOf = (session) => chatTokens(session, reportOf(session));
    const byRecent = (a, b) =>
        (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0) || String(a.id).localeCompare(String(b.id));
    const byTokens = (a, b) => tokensOf(b) - tokensOf(a) || byRecent(a, b);
    if (mode === "tokens") {
        return list.sort(byTokens);
    }
    if (mode === "model") {
        const primary = new Map();
        const groupTokens = new Map();
        for (const session of list) {
            const info = primaryChatModel(session, reportOf(session));
            primary.set(session.id, info);
            if (info.key) {
                groupTokens.set(info.key, (groupTokens.get(info.key) || 0) + tokensOf(session));
            }
        }
        return list.sort((a, b) => {
            const pa = primary.get(a.id) || { key: "", label: "" };
            const pb = primary.get(b.id) || { key: "", label: "" };
            if (!pa.key || !pb.key) {
                if (pa.key !== pb.key) {
                    return pa.key ? -1 : 1;
                }
                return byRecent(a, b);
            }
            if (pa.key !== pb.key) {
                const diff = (groupTokens.get(pb.key) || 0) - (groupTokens.get(pa.key) || 0);
                if (diff !== 0) {
                    return diff;
                }
                const labelDiff = pa.label.localeCompare(pb.label);
                if (labelDiff !== 0) {
                    return labelDiff;
                }
                return pa.key.localeCompare(pb.key);
            }
            return byTokens(a, b);
        });
    }
    return list.sort(byRecent);
}

/**
 * Daily tokens for a compact bar chart. Sorts by date and keeps the last `maxBars` days.
 * @param {{ date: string, tokens: number, costUsd: number }[]} days
 * @param {number} [maxBars]
 * @param {number} [maxHeight]
 */
function dailyChart(days, maxBars = 30, maxHeight = 52) {
    const list = Array.isArray(days)
        ? days
              .filter(
                  (day) =>
                      day &&
                      typeof day === "object" &&
                      typeof day.date === "string" &&
                      /^\d{4}-\d{2}-\d{2}$/.test(day.date) &&
                      Number.isFinite(day.tokens)
              )
              .slice()
              .sort((a, b) => a.date.localeCompare(b.date))
        : [];
    const slice = maxBars > 0 ? list.slice(-maxBars) : list;
    let maxTokens = 0;
    let totalTokens = 0;
    for (const day of slice) {
        const tokens = Math.max(0, day.tokens);
        totalTokens += tokens;
        if (tokens > maxTokens) {
            maxTokens = tokens;
        }
    }
    const bars = [];
    for (const day of slice) {
        const tokens = Math.max(0, day.tokens);
        const costUsd = asNumber(day.costUsd) || 0;
        let h = 1;
        if (maxTokens > 0 && tokens > 0) {
            h = Math.max(2, Math.round((tokens / maxTokens) * maxHeight));
        }
        bars.push({
            date: day.date,
            tokens,
            costUsd,
            h,
            pct: maxTokens > 0 ? Math.round((tokens / maxTokens) * 100) : 0,
        });
    }
    return {
        bars,
        maxTokens,
        totalTokens,
        truncated: list.length > slice.length,
        totalDays: list.length,
    };
}

/** @param {number | undefined} width */
function stripMode(width) {
    if (typeof width === "number" && Number.isFinite(width) && width > 0) {
        if (width < STRIP_BREAKPOINTS.compact) {
            return "compact";
        }
        if (width < STRIP_BREAKPOINTS.wide) {
            return "medium";
        }
    }
    return "wide";
}

module.exports = {
    RPC_ID,
    THRESHOLDS,
    STRIP_BREAKPOINTS,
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
    formatShare,
    formatAmount,
    usageSummary,
    usageAnalytics,
    sessionProcessedTokens,
    normalizeSessions,
    CHAT_SORTS,
    chatTokens,
    primaryChatModel,
    sortSessions,
    dailyChart,
    stripMode,
};
