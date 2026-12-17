// Run with: node --test
const test = require("node:test");
const assert = require("node:assert/strict");
const {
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
    sortSessions,
    dailyChart,
    stripMode,
} = require("../lib");

const NOW = Date.parse("2026-12-17T12:00:00Z");
const usd = (decimal) => ({ decimal, unit: { kind: "currency", code: "USD" } });
const credits = (decimal) => ({ decimal, unit: { kind: "count", unit: "credits" } });

test("collectGroups normalizes quota rows and percentUsed", () => {
    const groups = collectGroups({
        providers: [
            {
                providerId: "openai",
                label: "OpenAI",
                rows: [
                    { id: "a", label: "5h", type: "quota", percentRemaining: 97, resetsAt: "2026-12-17T15:04:00Z", account: "Plus" },
                    { id: "b", label: "Weekly", type: "quota", percentUsed: 2 },
                    { id: "c", label: "broken", type: "quota", percentRemaining: "nope" },
                ],
            },
            { providerId: "clamp", rows: [{ id: "x", percentRemaining: 150 }, { id: "y", percentUsed: -5 }] },
            { providerId: "empty", rows: [] },
        ],
    });
    assert.equal(groups.length, 2);
    assert.equal(groups[0].label, "OpenAI");
    assert.deepEqual(groups[0].accounts, ["Plus"]);
    assert.deepEqual(groups[0].rows, [
        {
            id: "a",
            label: "5h",
            kind: "quota",
            pct: 97,
            valueText: "97%",
            secondary: "",
            resetsAt: "2026-12-17T15:04:00Z",
            account: "Plus",
        },
        {
            id: "b",
            label: "Weekly",
            kind: "quota",
            pct: 98,
            valueText: "98%",
            secondary: "",
            resetsAt: undefined,
            account: undefined,
        },
    ]);
    assert.deepEqual(
        groups[1].rows.map((r) => r.pct),
        [100, 100]
    );
});

test("collectGroups supports balance, usage and status rows", () => {
    const groups = collectGroups({
        providers: [
            {
                providerId: "openrouter",
                label: "OpenRouter",
                rows: [
                    { id: "bal", label: "Balance", type: "balance", remaining: usd("12.5") },
                    { id: "cred", label: "Credits", type: "balance", amount: credits("5000") },
                    { id: "usage", label: "Spend", type: "usage", used: usd("5"), limit: usd("20") },
                    { id: "flag", label: "Status", type: "status", flag: true },
                    { id: "text", label: "Plan", type: "status", text: "Unlimited" },
                    { id: "empty", label: "Nothing", type: "status" },
                ],
            },
        ],
    });
    assert.equal(groups.length, 1);
    const rows = groups[0].rows;
    assert.equal(rows.length, 5);
    assert.equal(rows[0].valueText, "$12.50");
    assert.equal(rows[0].pct, null);
    assert.equal(rows[1].valueText, "5,000 credits");
    assert.equal(rows[2].pct, 75);
    assert.equal(rows[2].valueText, "$5.00");
    assert.equal(rows[2].secondary, "Used $5.00 of $20.00");
    assert.equal(rows[3].valueText, "Yes");
    assert.equal(rows[4].valueText, "Unlimited");
});

test("collectGroups computes pct for balance rows that have a limit", () => {
    const groups = collectGroups({
        providers: [
            {
                providerId: "p",
                rows: [{ id: "b", label: "Balance", type: "balance", remaining: usd("2.5"), limit: usd("10") }],
            },
        ],
    });
    assert.equal(groups[0].rows[0].pct, 25);
    assert.equal(groups[0].rows[0].valueText, "$2.50");
    assert.equal(groups[0].rows[0].secondary, "Limit $10.00");
});

test("collectGroups tolerates missing or malformed input", () => {
    assert.deepEqual(collectGroups(null), []);
    assert.deepEqual(collectGroups({ providers: [null, 7, { providerId: "p", rows: [null, "x"] }] }), []);
});

test("tone thresholds are red <=20, orange 20..50, green >50", () => {
    assert.equal(tone(0), "status-danger");
    assert.equal(tone(20), "status-danger");
    assert.equal(tone(20.1), "status-warning");
    assert.equal(tone(50), "status-warning");
    assert.equal(tone(50.1), "status-success");
    assert.equal(tone(100), "status-success");
});

test("worstPct returns the lowest remaining percentage or null", () => {
    assert.equal(worstPct([{ pct: 97 }, { pct: 12 }, { pct: 50 }]), 12);
    assert.equal(worstPct([{ pct: null }, { pct: 42 }]), 42);
    assert.equal(worstPct([]), null);
    assert.equal(worstPct([{ pct: null }]), null);
});

test("shortLabel compacts common quota windows", () => {
    assert.equal(shortLabel("5h"), "5h");
    assert.equal(shortLabel("Weekly"), "wk");
    assert.equal(shortLabel("Monthly"), "mo");
    assert.equal(shortLabel("Daily"), "day");
    assert.equal(shortLabel("very long custom window"), "very long c…");
    assert.equal(shortLabel(""), "Limit");
});

test("resetLabel formats remaining time in English", () => {
    assert.equal(resetLabel("2026-12-17T15:04:00Z", NOW), "resets in 3h 4m");
    assert.equal(resetLabel("2026-12-19T12:00:00Z", NOW), "resets in 2d 0h");
    assert.equal(resetLabel("2026-12-17T12:05:00Z", NOW), "resets in 5m");
    assert.equal(resetLabel("2026-12-17T11:00:00Z", NOW), "resets soon");
    assert.equal(resetLabel("bad", NOW), "");
    assert.equal(resetLabel(undefined, NOW), "");
});

test("clockLabel and itemHelp", () => {
    const at = new Date(2026, 11, 17, 9, 5).getTime();
    assert.equal(clockLabel(at), "09:05");
    assert.equal(clockLabel(NaN), "");
    assert.equal(
        itemHelp("OpenAI", { label: "5h", kind: "quota", pct: 97.4, valueText: "97%", resetsAt: "2026-12-17T15:04:00Z" }, NOW),
        "OpenAI · 5h: 97% left · resets in 3h 4m"
    );
    assert.equal(
        itemHelp("OpenRouter", { label: "Balance", kind: "balance", pct: null, valueText: "$12.50" }, NOW),
        "OpenRouter · Balance: $12.50"
    );
});

test("number, currency and amount formatters", () => {
    assert.equal(formatNumber(1234.5, 2), "1,234.5");
    assert.equal(formatNumber(-0.001, 2), "0");
    assert.equal(formatCompact(45122461), "45.1M");
    assert.equal(formatCompact(264700), "264.7K");
    assert.equal(formatCompact(1.5e9), "1.5B");
    assert.equal(formatCompact(253), "253");
    assert.equal(formatUsd(0), "$0.00");
    assert.equal(formatUsd(1.234), "$1.23");
    assert.equal(formatUsd(0.0032), "$0.0032");
    assert.equal(formatShare(0), "0%");
    assert.equal(formatShare(0.05), "<0.1%");
    assert.equal(formatShare(25), "25%");
    assert.equal(formatShare(33.333), "33.3%");
    assert.equal(formatShare(99.96), "100%");
    assert.equal(formatShare(NaN), "");
    assert.equal(formatAmount(usd("1234.5")), "$1,234.50");
    assert.equal(formatAmount({ decimal: "12.5", unit: { kind: "currency", code: "EUR" } }), "€12.50");
    assert.equal(formatAmount({ decimal: "12.5", unit: { kind: "currency", code: "CHF" } }), "12.50 CHF");
    assert.equal(formatAmount({ decimal: "7", unit: { kind: "custom", symbol: "★" } }), "★7");
    assert.equal(formatAmount(null), "");
});

test("usageSummary formats OpenCode usage totals", () => {
    const summary = usageSummary({
        totals: {
            costUsd: 1.234,
            requests: 253,
            tokens: { processed: 45122461 },
            unpricedTokens: 1000,
        },
    });
    assert.deepEqual(summary, {
        tokensText: "45.1M",
        requestsText: "253",
        costText: "$1.23",
        unpriced: true,
    });
    assert.equal(usageSummary(null), null);
    assert.equal(usageSummary({}), null);
});

test("stripMode picks density from available width", () => {
    assert.equal(stripMode(undefined), "wide");
    assert.equal(stripMode(0), "wide");
    assert.equal(stripMode(500), "compact");
    assert.equal(stripMode(620), "medium");
    assert.equal(stripMode(899), "medium");
    assert.equal(stripMode(900), "wide");
    assert.equal(stripMode(1600), "wide");
});

test("USAGE_RANGES exposes the selectable ranges with Today as default", () => {
    assert.equal(DEFAULT_USAGE_RANGE, "today");
    assert.deepEqual(
        USAGE_RANGES.map((r) => r.id),
        ["today", "7d", "30d", "90d", "all"]
    );
    assert.deepEqual(
        USAGE_RANGES.map((r) => r.label),
        ["Today", "7d", "30d", "90d", "All"]
    );
});

const reportFixture = {
    range: "7d",
    generatedAtMs: 1797508903995,
    totals: {
        costUsd: 1.234,
        sessions: 10,
        requests: 708,
        tokens: { processed: 146948454, cachedInput: 142778644, uncachedInput: 3185019, output: 984791 },
        unpricedTokens: 1000000,
        unpricedShare: 0.25,
    },
    providers: [
        { providerID: "openai", tokens: 1000000, costUsd: 1.234, tokenShare: 0.25, requests: 12 },
        { providerID: "opencode-go", tokens: 3000000, costUsd: 0, tokenShare: 0.75, requests: 696 },
    ],
    models: [
        {
            providerID: "openai",
            modelID: "gpt-x",
            tokens: 1000000,
            tokenShare: 0.25,
            costUsd: 1.234,
            costShare: 1,
            priced: true,
            unpricedTokens: 0,
            tokensByType: { input: 100000, cacheRead: 800000, cacheWrite: 0, output: 100000 },
        },
        {
            providerID: "opencode-go",
            modelID: "deepseek-v4.1-flash",
            tokens: 3000000,
            tokenShare: 0.75,
            costUsd: 0,
            costShare: 0,
            priced: false,
            unpricedTokens: 3000000,
            tokensByType: { input: 100000, cacheRead: 2750000, cacheWrite: 0, output: 150000 },
        },
        { providerID: "opencode", modelID: "unused-model", tokens: 0, tokenShare: 0, costUsd: 0 },
    ],
    days: [
        { date: "2026-12-16", tokens: 1000, costUsd: 0.1 },
        { date: "2026-12-17", tokens: 4000, costUsd: 0.4 },
    ],
    providerNames: { openai: "OpenAI", "opencode-go": "OpenCode Go" },
};

test("usageAnalytics normalizes totals, providers, models and days", () => {
    const a = usageAnalytics(reportFixture);
    assert.equal(a.range, "7d");
    assert.equal(a.totals.costText, "$1.23");
    assert.equal(a.totals.tokensText, "146.9M");
    assert.equal(a.totals.requestsText, "708");
    assert.equal(a.totals.sessions, 10);
    assert.equal(a.totals.unpriced, true);
    assert.equal(a.totals.unpricedPct, 25);
    assert.equal(a.totals.cachedInput, 142778644);
    assert.equal(a.providers[0].name, "OpenAI");
    assert.equal(a.providers[0].tokensText, "1M");
    assert.equal(a.providers[0].costText, "$1.23");
    assert.equal(a.providers[0].sharePct, 25);
    assert.equal(a.providers[1].name, "OpenCode Go");
    assert.equal(a.providers[1].requests, 696);
    assert.equal(a.models.length, 2);
    assert.equal(a.models[0].id, "opencode-go/deepseek-v4.1-flash");
    assert.equal(a.models[0].label, "deepseek-v4.1-flash");
    assert.equal(a.models[0].tokensText, "3M");
    assert.equal(a.models[0].sharePct, 75);
    assert.equal(a.models[0].shareText, "75%");
    assert.equal(a.models[0].providerName, "OpenCode Go");
    assert.equal(a.models[0].breakdownText, "In 100K · Cache 2.8M · Out 150K");
    assert.equal(a.models[0].unpricedText, "3M");
    assert.equal(a.models[1].id, "openai/gpt-x");
    assert.equal(a.models[1].costText, "$1.23");
    assert.equal(a.models[1].shareText, "25%");
    assert.equal(a.models[1].priced, true);
    assert.equal(a.days.length, 2);
    assert.equal(usageAnalytics(null), null);
    assert.equal(usageAnalytics({}), null);
});

test("usageAnalytics prefixes duplicate model ids and derives missing shares", () => {
    const a = usageAnalytics({
        totals: { tokens: { processed: 100 }, costUsd: 0, requests: 2 },
        providerNames: { alpha: "Provider A", beta: "Provider B" },
        models: [
            { providerID: "alpha", modelID: "shared", tokens: 30, costUsd: 0 },
            { providerID: "beta", modelID: "shared", tokens: 70, costUsd: 0 },
            { providerID: "beta", modelID: "tiny", tokens: 0, costUsd: 0 },
        ],
    });
    assert.equal(a.models.length, 2);
    assert.equal(a.models[0].label, "Provider B / shared");
    assert.equal(a.models[0].sharePct, 70);
    assert.equal(a.models[0].shareText, "70%");
    assert.equal(a.models[1].label, "Provider A / shared");
    assert.equal(a.models[1].sharePct, 30);
    assert.equal(a.models[1].breakdownText, "");
});

test("sessionProcessedTokens counts input, output, reasoning and cache", () => {
    assert.equal(
        sessionProcessedTokens({
            input: 100,
            output: 20,
            reasoning: 5,
            cache: { read: 1000, write: 7 },
        }),
        1132
    );
    assert.equal(sessionProcessedTokens(null), 0);
    assert.equal(sessionProcessedTokens({ input: "10", cache: { read: "5" } }), 15);
});

test("normalizeSessions sorts recent chats first, formats values and limits", () => {
    const list = normalizeSessions(
        [
            { id: "old", title: "Old chat", cost: 0.5, tokens: { input: 10, output: 5 }, time: { updated: 100 } },
            {
                id: "new",
                title: "  New chat  ",
                cost: 0,
                tokens: { input: 1000, output: 200, cache: { read: 5000 } },
                time: { updated: 300 },
                model: { id: "deepseek" },
                location: { directory: "D:\\Projects" },
            },
            { id: "no-title", tokens: {}, time: { created: 200 } },
            { id: "", title: "bad" },
            null,
        ],
        2
    );
    assert.equal(list.length, 2);
    assert.equal(list[0].id, "new");
    assert.equal(list[0].title, "New chat");
    assert.equal(list[0].tokens, 6200);
    assert.equal(list[0].tokensText, "6.2K");
    assert.equal(list[0].costText, "$0.00");
    assert.equal(list[0].model, "deepseek");
    assert.equal(list[0].directory, "D:\\Projects");
    assert.equal(list[1].id, "no-title");
    assert.equal(list[1].title, "Untitled chat");
    assert.equal(list[1].costText, "$0.00");
    assert.equal(normalizeSessions(list, 0).length, 2);
    const all = normalizeSessions(
        [
            { id: "old", title: "Old chat", cost: 0.5, tokens: { input: 10, output: 5 }, time: { updated: 100 } },
            { id: "new", title: "New chat", tokens: {}, time: { updated: 300 } },
        ],
        0
    );
    assert.equal(all.length, 2);
    assert.equal(all[1].costText, "$0.50");
});

test("dailyChart computes heights, truncates to last bars and handles zero tokens", () => {
    const chart = dailyChart(
        [
            { date: "2026-12-14", tokens: 0, costUsd: 0 },
            { date: "2026-12-15", tokens: 100, costUsd: 0.1 },
            { date: "2026-12-16", tokens: 200, costUsd: 0.2 },
            { date: "2026-12-17", tokens: 400, costUsd: 0.4 },
        ],
        3,
        50
    );
    assert.equal(chart.totalDays, 4);
    assert.equal(chart.truncated, true);
    assert.equal(chart.maxTokens, 400);
    assert.deepEqual(
        chart.bars.map((b) => [b.date, b.h, b.pct]),
        [
            ["2026-12-15", 13, 25],
            ["2026-12-16", 25, 50],
            ["2026-12-17", 50, 100],
        ]
    );
    const empty = dailyChart([{ date: "2026-12-17", tokens: 0, costUsd: 0 }]);
    assert.equal(empty.maxTokens, 0);
    assert.equal(empty.bars[0].h, 1);
    assert.deepEqual(dailyChart(null).bars, []);
    assert.equal(chart.totalTokens, 700);
});

test("formatCompact promotes values that would round to 1000K/M/B", () => {
    assert.equal(formatCompact(999.96), "1K");
    assert.equal(formatCompact(999999), "1M");
    assert.equal(formatCompact(999999999), "1B");
    assert.equal(formatCompact(1500), "1.5K");
});

test("usageAnalytics sorts days ascending and derives provider share when missing", () => {
    const a = usageAnalytics({
        totals: { tokens: { processed: 100 }, costUsd: 0, requests: 1 },
        providers: [{ providerID: "p", tokens: 75 }],
        days: [
            { date: "2026-12-17", tokens: 2 },
            { date: "invalid", tokens: 9 },
            { date: "2026-12-15", tokens: 1 },
        ],
    });
    assert.deepEqual(a.days.map((d) => d.date), ["2026-12-15", "2026-12-17"]);
    assert.equal(a.providers[0].sharePct, 75);
});

test("dailyChart sorts days, ignores invalid entries and sums displayed tokens", () => {
    const days = [
        { date: "2026-12-17", tokens: 300, costUsd: 0.3 },
        { date: "2026-12-15", tokens: 100 },
        { date: "bad", tokens: 999 },
        { date: "2026-12-16", tokens: -5 },
    ];
    const chart = dailyChart(days, 2, 50);
    assert.deepEqual(chart.bars.map((b) => b.date), ["2026-12-16", "2026-12-17"]);
    assert.equal(chart.truncated, true);
    assert.equal(chart.totalDays, 3);
    assert.equal(chart.totalTokens, 300);
    assert.equal(chart.maxTokens, 300);
    assert.equal(chart.bars[0].h, 1);
    assert.equal(chart.bars[0].tokens, 0);
    assert.equal(chart.bars[1].h, 50);
    const full = dailyChart(days, 0, 50);
    assert.equal(full.totalTokens, 400);
    assert.deepEqual(full.bars.map((b) => b.date), ["2026-12-15", "2026-12-16", "2026-12-17"]);
});

test("sortSessions orders chats by recent, tokens and dominant model", () => {
    const sessions = [
        { id: "a", title: "A", tokens: 100, updatedAt: 30, model: "m-old" },
        { id: "b", title: "B", tokens: 300, updatedAt: 10, model: "m-1" },
        { id: "c", title: "C", tokens: 200, updatedAt: 20, model: "m-2" },
        { id: "d", title: "D", tokens: 100, updatedAt: 20, model: "m-1" },
        { id: "e", title: "E", tokens: 50, updatedAt: 5, model: "" },
    ];
    assert.deepEqual(
        sortSessions(sessions, "recent").map((s) => s.id),
        ["a", "c", "d", "b", "e"]
    );
    assert.deepEqual(
        sortSessions(sessions, "tokens").map((s) => s.id),
        ["b", "c", "a", "d", "e"]
    );
    const reports = {
        a: { models: [{ id: "p/x", label: "x", tokens: 50 }] },
        b: { models: [{ id: "p/y", label: "y", tokens: 90 }] },
        c: { models: [{ id: "p/x", label: "x", tokens: 40 }] },
    };
    assert.deepEqual(
        sortSessions(sessions, "model", reports).map((s) => s.id),
        ["c", "a", "b", "d", "e"]
    );
    const originalIds = sessions.map((s) => s.id);
    assert.deepEqual(originalIds, ["a", "b", "c", "d", "e"]);
    assert.deepEqual(
        CHAT_SORTS.map((s) => s.id),
        ["recent", "tokens", "model"]
    );
});

test("chatTokens prefers usage report totals and sortSessions uses them when available", () => {
    assert.equal(chatTokens({ tokens: 10 }, { totals: { tokens: { processed: 25 } } }), 25);
    assert.equal(chatTokens({ tokens: 10 }, { totals: { tokens: 7 } }), 7);
    assert.equal(chatTokens({ tokens: 10 }, null), 10);
    assert.equal(chatTokens({ tokens: -5 }, null), 0);
    assert.equal(chatTokens(null, {}), 0);

    const sessions = [
        { id: "a", tokens: 900, updatedAt: 30, model: "deepseek" },
        { id: "b", tokens: 500, updatedAt: 20, model: "deepseek" },
        { id: "c", tokens: 100, updatedAt: 10, model: "deepseek" },
    ];
    // Session-list counters say a > b > c, but live usage reports show c > b > a.
    const reports = {
        a: { totals: { tokens: { processed: 150 } }, models: [{ id: "go/deepseek", label: "deepseek", tokens: 150 }] },
        b: { totals: { tokens: { processed: 250 } }, models: [{ id: "go/deepseek", label: "deepseek", tokens: 250 }] },
        c: { totals: { tokens: { processed: 950 } }, models: [{ id: "go/deepseek", label: "deepseek", tokens: 950 }] },
    };
    assert.deepEqual(
        sortSessions(sessions, "tokens", reports).map((s) => s.id),
        ["c", "b", "a"]
    );
    assert.deepEqual(
        sortSessions(sessions, "tokens").map((s) => s.id),
        ["a", "b", "c"]
    );
    assert.deepEqual(
        sortSessions(sessions, "model", reports).map((s) => s.id),
        ["c", "b", "a"]
    );
});
