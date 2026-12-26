import { prepareWAMessageMedia, proto } from "@whiskeysockets/baileys";

// 10 clean, mobile-friendly layouts x 10 minimal icons = 100 unique styles (.menustyle 1-100)
const LAYOUTS = [
    ["╭─ *%T*", "│ %I %C", "╰──────────"],
    ["● *%T*", "  %I %C", ""],
    ["── *%T* ──", " %I %C", ""],
    ["┌ *%T*", "├ %I %C", "└────────"],
    ["▸ *%T*", "  %I %C", ""],
    ["› *%T*", "  %I %C", ""],
    ["▪ *%T*", "  %I %C", ""],
    ["· *%T* ·", "  %I %C", "──────────"],
    ["┃ *%T*", "┃ %I %C", ""],
    ["◇ *%T*", "  %I %C", ""],
];

const ICONS = ["•", "›", "▪", "◦", "▸", "✦", "–", "◇", "·", "→"];

const BUILTIN_DESC = {
    image: "AI image gen",
    mp3: "Video to MP3",
    vv: "Reveal view-once",
    ping: "Check latency",
    ping2: "System stats",
    pair: "Pairing info",
    send: "Send WA msg",
    settings: "View settings",
    mode: "Public / private",
    menustyle: "Style 1–100",
    menusize: "Small / def / big",
    autodl: "Auto download",
    autoreact: "Auto reaction",
    autobgm: "Auto BGM",
    antiviewonce: "Auto view-once",
    autostatusview: "Auto view status",
    alwaysonline: "Stay online",
};

function makeBar(pct, width = 8) {
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    const filled = Math.round((clamped / 100) * width);
    return "▓".repeat(filled) + "░".repeat(width - filled);
}

function buildGroups(downloads = [], categories = {}) {
    const mergeUnique = (...lists) => [...new Set(lists.flat().filter(Boolean))];
    const hasCats = categories && Object.keys(categories).length > 0;

    const groups = [
        ["DOWNLOAD", hasCats ? (categories.DOWNLOAD || []) : downloads],
        ["AI", categories.AI || []],
        ["CHANNEL", categories.CHANNEL || []],
        ["TOOLS", mergeUnique(categories.TOOLS || [], ["vv", "image", "mp3", "send", "ping", "ping2", "pair"])],
        ["CUSTOM", categories.CUSTOM || []],
        ["ADMIN", categories.ADMIN || []],
        ["SETTINGS", ["settings", "mode", "menustyle", "menusize", "antiviewonce", "autodl", "autoreact", "autobgm", "autostatusview", "alwaysonline"]],
    ];

    return groups.filter(([, cmds]) => cmds.length > 0);
}

export function renderMenu({
    style = 1,
    size = "default",
    themeName = "",
    name = "RAHUL AI MINI",
    owner = "OWNER",
    user = "",
    mode = "public",
    uptime = "0s",
    ramMb = "",
    heapPct = 0,
    date = "",
    time = "",
    prefix = ".",
    downloads = [],
    categories = {},
    descriptions = {},
}) {
    const idx = ((Number(style) || 1) - 1 + 100) % 100;
    const styleId = idx + 1;
    const [top, row, end] = LAYOUTS[idx % LAYOUTS.length];
    const icon = ICONS[Math.floor(idx / LAYOUTS.length) % ICONS.length];
    const normSize = ["small", "default", "big"].includes(size) ? size : "default";
    const label = themeName || `STYLE #${styleId}`;
    const groups = buildGroups(downloads, categories);
    const totalCmds = groups.reduce((acc, [, list]) => acc + list.length, 0);
    const cleanUser = String(user || "").trim();

    // SMALL: ultra-compact text-only layout
    if (normSize === "small") {
        const header = `*${name}* · ${mode.toUpperCase()} · ${uptime} · ${totalCmds} cmds · #${styleId}`;
        const sections = groups.map(([title, cmds]) => {
            const line = cmds.map((c) => `${prefix}${c}`).join(" · ");
            return `*${title}*\n${line}`;
        });
        return [header, ...sections].join("\n\n");
    }

    const descMap = { ...BUILTIN_DESC, ...descriptions };
    const divider = "────────────────";

    // Header / Info Card
    const cardLines = [`*${name}* · ${label}`, divider];
    if (normSize === "big") {
        if (cleanUser) cardLines.push(`${icon} Hi, *${cleanUser}*`);
        if (date || time) cardLines.push(`${icon} *Date:* ${[date, time].filter(Boolean).join(" · ")}`);
        cardLines.push(`${icon} *Owner:* ${owner}`);
        cardLines.push(`${icon} *Mode:* ${mode.toUpperCase()}  |  *Prefix:* ${prefix}`);
        cardLines.push(`${icon} *Uptime:* ${uptime}`);
        if (ramMb) cardLines.push(`${icon} *Memory:* ${ramMb} MB  ${makeBar(heapPct)} ${heapPct}%`);
        cardLines.push(`${icon} *Cmds:* ${totalCmds}  |  *Size:* BIG`);
        cardLines.push(`${icon} *Style:* #${styleId}/100`);
    } else {
        if (cleanUser) cardLines.push(`${icon} *User:* ${cleanUser}`);
        cardLines.push(`${icon} *Owner:* ${owner}`);
        cardLines.push(`${icon} *Mode:* ${mode.toUpperCase()}  |  *Prefix:* ${prefix}`);
        cardLines.push(`${icon} *Uptime:* ${uptime}`);
        if (ramMb) cardLines.push(`${icon} *Memory:* ${ramMb} MB  ${makeBar(heapPct)}`);
        cardLines.push(`${icon} *Cmds:* ${totalCmds}  |  *Style:* #${styleId}/100`);
    }
    cardLines.push(divider);

    // Category Sections
    const blocks = groups.map(([title, cmds]) => {
        const heading = normSize === "big" ? `${title} (${cmds.length})` : title;
        const lines = cmds.map((c) => {
            const cmdText = `${prefix}${c}`;
            const lineText = normSize === "big" && descMap[c] ? `${cmdText} — ${descMap[c]}` : cmdText;
            return row.replace("%I", icon).replace("%C", lineText);
        });
        return [top.replace("%T", heading), ...lines, end].filter(Boolean).join("\n");
    });

    const footer = normSize === "big"
        ? `${divider}\n${icon} ${prefix}menustyle <1-100|random>\n${icon} ${prefix}menusize <small|default|big>\n${icon} ${prefix}menu2 for next style`
        : `${prefix}menustyle <1-100|random> · ${prefix}menusize <small|default|big>`;

    return [cardLines.join("\n"), ...blocks, footer].join("\n\n");
}

// ===================== MENU: SWIPE CARD (CAROUSEL) STYLE =====================
const MENU2_IMAGE = "https://sam-cdn.zone.id/files/zLYtbiKppG.jpg";

function smallCaps(text) {
    const map = "ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ";
    return String(text).replace(/[a-z]/gi, (c) => map[c.toLowerCase().charCodeAt(0) - 97]);
}

function menu2CardText(title, list, prefix) {
    return [
        `┌───⬟ ${smallCaps(title)} ${smallCaps("command list")} ⬟───`,
        "",
        ...list.map((c) => `│ ⬡ ${prefix}${smallCaps(c)}`),
        "",
        `│ ${smallCaps("total commands list")} : ${list.length}`,
        "└────────────────⬟",
    ].join("\n");
}

export async function sendMenu(sock, jid, {
    name = "RAHUL AI MINI",
    owner = "OWNER",
    prefix = ".",
    image = MENU2_IMAGE,
    downloads = [],
    categories = {},
} = {}) {
    const base = buildGroups(downloads, categories);
    const listed = new Set(base.flatMap(([, list]) => list));
    const main = ["menu", "menu2", "play", "song", "vv"].filter((c) => !listed.has(c));
    // Motha category asel tar 20-20 che cards
    const groups = [["MAIN", main], ...base]
        .filter(([, list]) => list.length)
        .flatMap(([title, list]) => Array.from({ length: Math.ceil(list.length / 20) }, (_, i) => [title, list.slice(i * 20, i * 20 + 20)]));
    try {
        const { imageMessage } = await prepareWAMessageMedia({ image: { url: image } }, { upload: sock.waUploadToServer });
        // WhatsApp ek carousel madhe 10 cards paryant
        for (let start = 0; start < groups.length; start += 10) {
            const cards = groups.slice(start, start + 10).map(([title, list]) => ({
                header: { hasMediaAttachment: true, imageMessage },
                body: { text: menu2CardText(title, list, prefix) },
                footer: { text: `${smallCaps("powered by")}\n${smallCaps(owner)}` },
                nativeFlowMessage: { buttons: [] },
            }));
            const message = proto.Message.fromObject({
                interactiveMessage: {
                    body: { text: smallCaps(name) },
                    carouselMessage: { cards, messageVersion: 1 },
                },
            });
            await sock.relayMessage(jid, message, {
                additionalNodes: [{
                    tag: "biz",
                    attrs: {},
                    content: [{ tag: "interactive", attrs: { type: "native_flow", v: "1" }, content: [{ tag: "native_flow", attrs: { v: "9", name: "mixed" } }] }],
                }],
            });
        }
    } catch (err) {
        console.log("[MENU] Carousel failed:", err?.message || err);
        const caption = groups.map(([title, list]) => menu2CardText(title, list, prefix)).join("\n\n");
        try { await sock.sendMessage(jid, { image: { url: image }, caption }); }
        catch { await sock.sendMessage(jid, { text: caption }); }
    }
}
