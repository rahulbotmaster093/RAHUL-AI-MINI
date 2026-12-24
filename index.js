import { renderMenu } from "./menu.js";
import { startWeb } from "./web.js";
import { loadPlugins, plugins, commandList, pluginCategories } from "./plugins.js";
import { resolveMedia } from "./plugins/downloader.js";
import fs from "fs";
import path from "path";
import os from "os";
import zlib from "zlib";
import http from "http";
import { spawn } from "child_process";
import pino from "pino";
import {
    makeWASocket,
    useMultiFileAuthState,
    makeCacheableSignalKeyStore,
    fetchLatestBaileysVersion,
    Browsers,
    DisconnectReason,
    downloadContentFromMessage,
    jidNormalizedUser,
} from "@whiskeysockets/baileys";

// ===================== LOAD .ENV (NO EXTRA DEPS) =====================
function loadEnvFile() {
    const envPath = path.join(import.meta.dirname, ".env");
    if (!fs.existsSync(envPath)) return;
    try {
        for (const rawLine of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
            const line = rawLine.trim();
            if (!line || line.startsWith("#")) continue;
            const eq = line.indexOf("=");
            if (eq === -1) continue;
            const key = line.slice(0, eq).trim();
            let val = line.slice(eq + 1).trim();
            if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
                val = val.slice(1, -1);
            }
            if (!(key in process.env) || process.env[key] === "") {
                process.env[key] = val;
            }
        }
    } catch {}
}
loadEnvFile();

const cliPairIdx = process.argv.indexOf("--pair");
const CLI_PAIR_NUMBER = (cliPairIdx !== -1 ? process.argv[cliPairIdx + 1] : process.env.PAIR_NUMBER || "").replace(/\D/g, "");
const CLI_PAIR_APP = String(process.env.PAIR_APP || "whatsapp").toLowerCase() === "business" ? "business" : "whatsapp";

// ===================== CONFIG (RAHUL AI MINI) =====================
const CONFIG = {
    BOT_NAME: "RAHUL AI MINI",
    OWNER_NAME: "RAHUL MASTER",
    FOOTER: "powered by rahul master",
    PREFIX: ".",
    MENU_IMAGE: "https://sam-cdn.zone.id/files/auK2ZZqdOB.jpg",
    STARTUP_IMAGE: "https://sam-cdn.zone.id/files/auK2ZZqdOB.jpg",
    PORT: Number(process.env.PORT || 8000),
    // Session is kept strictly in environment variables (never hardcoded in source)
    SESSION_ID: String(process.env.SESSION_ID || "").trim(),
    PAIR_API_URL: String(process.env.PAIR_API_URL || "https://rahul-ai-mini-pair.onrender.com/pair").replace(/\/+$/, ""),
    SETTINGS_FILE: path.join(os.tmpdir(), "rahul-ai-mini-settings.json"),
    AUTH_DIR: path.join(os.tmpdir(), "rahul-ai-mini-auth"),
};

const DEFAULT_SETTINGS = {
    autostatusview: true,
    alwaysonline: false,
    mode: "public", // "public" | "private"
    autodl: true,
    autoreact: true,
    autobgm: false,
    antiviewonce: false,
    menuStyle: 1, // 1..100
    menuSize: "default", // "small" | "default" | "big"
};

const AUTO_REACT_EMOJIS = ["😂", "😀", "😅", "😃", "🌹", "🌷", "💮", "🌸", "❤️", "💯", "💥"];

function loadSettings() {
    try {
        if (fs.existsSync(CONFIG.SETTINGS_FILE)) {
            const parsed = JSON.parse(fs.readFileSync(CONFIG.SETTINGS_FILE, "utf8"));
            return { ...DEFAULT_SETTINGS, ...parsed };
        }
    } catch {}
    return { ...DEFAULT_SETTINGS };
}

function saveSettings(nextSettings) {
    try {
        fs.writeFileSync(CONFIG.SETTINGS_FILE, JSON.stringify(nextSettings, null, 2));
    } catch {}
}

let settings = loadSettings();
const startTime = Date.now();
const logger = pino({ level: "silent" });
let isConnected = false;
let isStarting = false;
let reconnectAttempts = 0;
let reconnectTimer = null;
let keepAliveTimer = null;
let activeSock = null;
let targetApp = CLI_PAIR_APP; // "whatsapp" | "business"
let lastPairCode = null;
let cliPairRequested = false;

// ===================== LED EDGE LIGHTING BANNER LOGS =====================
const LED_PALETTE = [
    "\x1b[38;5;196m", // Red
    "\x1b[38;5;208m", // Orange
    "\x1b[38;5;226m", // Yellow
    "\x1b[38;5;46m",  // Neon Green
    "\x1b[38;5;51m",  // Cyan
    "\x1b[38;5;21m",  // Blue
    "\x1b[38;5;129m", // Purple
    "\x1b[38;5;201m", // Magenta
];
const RESET = "\x1b[0m";
const BOLD = "\x1b[1m";

function printLedBanner(frame = 0, statusLabel = null) {
    const c1 = LED_PALETTE[frame % LED_PALETTE.length];
    const c2 = LED_PALETTE[(frame + 2) % LED_PALETTE.length];
    const c3 = LED_PALETTE[(frame + 4) % LED_PALETTE.length];
    const bar = "═".repeat(52);
    const stateText = (statusLabel || (isConnected ? "ONLINE" : "BOOTING")).padEnd(10);
    const lines = [
        `${c1}${BOLD}╔${bar}╗${RESET}`,
        `${c2}${BOLD}║  ${c3}██████╗  █████╗ ██╗  ██╗██╗   ██╗██╗      █████╗ ██╗${c2}  ║${RESET}`,
        `${c2}${BOLD}║  ${c3}██╔══██╗██╔══██╗██║  ██║██║   ██║██║     ██╔══██╗██║${c2}  ║${RESET}`,
        `${c3}${BOLD}║  ${c1}██████╔╝███████║███████║██║   ██║██║     ███████║██║${c3}  ║${RESET}`,
        `${c3}${BOLD}║  ${c1}██╔══██╗██╔══██║██╔══██║██║   ██║██║     ██╔══██║██║${c3}  ║${RESET}`,
        `${c1}${BOLD}║  ${c2}██║  ██║██║  ██║██║  ██║╚██████╔╝███████╗██║  ██║██║${c1}  ║${RESET}`,
        `${c1}${BOLD}║  ${c2}╚═╝  ╚═╝╚═╝  ╚═╝╚═╝  ╚═╝ ╚═════╝ ╚══════╝╚═╝  ╚═╝╚═╝${c1}  ║${RESET}`,
        `${c2}${BOLD}║   OWNER: ${CONFIG.OWNER_NAME.padEnd(16)} STATUS: ${stateText}   ║${RESET}`,
        `${c3}${BOLD}╚${bar}╝${RESET}`,
    ];
    console.log("\n" + lines.join("\n") + "\n");
}

// ===================== KOYEB HEALTH SERVER =====================
function startHealthServer() {
    startWeb({
        port: CONFIG.PORT,
        getSock: () => activeSock,
        setTargetApp: (app) => {
            targetApp = app === "business" ? "business" : "whatsapp";
        },
        requestPairingCodeFor: async (digits, app) => {
            targetApp = app === "business" ? "business" : "whatsapp";
            if (!activeSock) throw new Error("Bot socket is still starting");
            if (activeSock.authState.creds.registered) throw new Error("Bot is already linked");
            await waitForSocketReady(activeSock, 15000);
            const code = await activeSock.requestPairingCode(digits);
            lastPairCode = code;
            return code;
        },
        sendMessageTo: async (digits, text) => {
            if (!activeSock || !isConnected) throw new Error("Bot is not connected yet");
            const jid = await resolveRecipientJid(activeSock, digits);
            await activeSock.sendMessage(jid, { text });
            return { jid };
        },
        status: () => ({
            status: "ok",
            bot: CONFIG.BOT_NAME,
            owner: CONFIG.OWNER_NAME,
            footer: CONFIG.FOOTER,
            connected: isConnected,
            registered: Boolean(activeSock?.authState?.creds?.registered),
            user: activeSock?.user?.id ? normalizeJid(activeSock.user.id) : null,
            app: targetApp,
        }),
    });
}

function ensureDir(dir) {
    fs.mkdirSync(dir, { recursive: true });
}

function normalizeJid(jid = "") {
    if (!jid) return "";
    if (jid.endsWith("@lid")) return jid;
    try {
        return jidNormalizedUser(jid);
    } catch {
        return jid;
    }
}

function normalizePhoneToJid(input = "") {
    const digits = String(input).replace(/\D/g, "");
    if (digits.length < 8 || digits.length > 15) return "";
    return `${digits}@s.whatsapp.net`;
}

async function resolveRecipientJid(sock, input) {
    const clean = String(input || "").trim();
    if (clean.includes("@")) return normalizeJid(clean);
    const digits = clean.replace(/\D/g, "");
    if (digits.length < 8 || digits.length > 15) {
        throw new Error("Invalid phone number (use country code, e.g. 919089659697)");
    }
    try {
        const res = await sock.onWhatsApp(digits);
        const match = Array.isArray(res) ? res.find((r) => r?.exists) : null;
        if (match?.jid) return normalizeJid(match.jid);
        throw new Error(`Number ${digits} is not registered on WhatsApp / WhatsApp Business`);
    } catch (err) {
        if (/not registered/i.test(err?.message || "")) throw err;
        return normalizePhoneToJid(digits);
    }
}

function waitForSocketReady(sock, timeoutMs = 15000) {
    return new Promise((resolve) => {
        if (sock?.ws?.isOpen) return resolve();
        const start = Date.now();
        const timer = setInterval(() => {
            if (sock?.ws?.isOpen || Date.now() - start >= timeoutMs) {
                clearInterval(timer);
                resolve();
            }
        }, 250);
    });
}

function extractViewOnceMedia(rawMessage) {
    if (!rawMessage) return null;
    let container = rawMessage;
    let isViewOnce = false;

    for (let i = 0; i < 6 && container; i++) {
        if (container.ephemeralMessage?.message) {
            container = container.ephemeralMessage.message;
        } else if (container.viewOnceMessage?.message) {
            isViewOnce = true;
            container = container.viewOnceMessage.message;
        } else if (container.viewOnceMessageV2?.message) {
            isViewOnce = true;
            container = container.viewOnceMessageV2.message;
        } else if (container.viewOnceMessageV2Extension?.message) {
            isViewOnce = true;
            container = container.viewOnceMessageV2Extension.message;
        } else {
            break;
        }
    }
    if (!container) return null;

    if (container.imageMessage && (isViewOnce || container.imageMessage.viewOnce)) {
        return { type: "image", message: container.imageMessage, caption: container.imageMessage.caption || "", mimetype: container.imageMessage.mimetype || "image/jpeg" };
    }
    if (container.videoMessage && (isViewOnce || container.videoMessage.viewOnce)) {
        return { type: "video", message: container.videoMessage, caption: container.videoMessage.caption || "", mimetype: container.videoMessage.mimetype || "video/mp4" };
    }
    if (container.audioMessage && (isViewOnce || container.audioMessage.viewOnce)) {
        return { type: "audio", message: container.audioMessage, caption: "", mimetype: container.audioMessage.mimetype || "audio/ogg; codecs=opus", ptt: Boolean(container.audioMessage.ptt) };
    }
    return null;
}

async function downloadMediaBuffer(mediaMsg, mediaType) {
    const stream = await downloadContentFromMessage(mediaMsg, mediaType);
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    return Buffer.concat(chunks);
}

function buildViewOncePayload(info, buffer, extraNote = "") {
    const capParts = [];
    if (info.caption) capParts.push(info.caption);
    if (extraNote) capParts.push(extraNote);
    capParts.push(CONFIG.FOOTER);
    const caption = capParts.join("\n\n");

    if (info.type === "image") {
        return { image: buffer, mimetype: info.mimetype, caption: caption || `🔓 *${CONFIG.BOT_NAME}* — View Once\n${CONFIG.FOOTER}` };
    }
    if (info.type === "video") {
        return { video: buffer, mimetype: info.mimetype, caption: caption || `🔓 *${CONFIG.BOT_NAME}* — View Once\n${CONFIG.FOOTER}` };
    }
    return { audio: buffer, mimetype: info.mimetype, ptt: info.ptt };
}

function unwrapMessage(message) {
    let m = message;
    for (let i = 0; i < 6 && m; i++) {
        if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
        else if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
        else if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
        else if (m.viewOnceMessageV2Extension?.message) m = m.viewOnceMessageV2Extension.message;
        else if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
        else break;
    }
    return m;
}

function extractText(msg) {
    const m = unwrapMessage(msg?.message);
    if (!m) return "";
    if (m.conversation) return m.conversation.trim();
    if (m.extendedTextMessage?.text) return m.extendedTextMessage.text.trim();
    if (m.imageMessage?.caption) return m.imageMessage.caption.trim();
    if (m.videoMessage?.caption) return m.videoMessage.caption.trim();
    if (m.documentMessage?.caption) return m.documentMessage.caption.trim();
    if (m.buttonsResponseMessage?.selectedButtonId) return m.buttonsResponseMessage.selectedButtonId.trim();
    if (m.templateButtonReplyMessage?.selectedId) return m.templateButtonReplyMessage.selectedId.trim();
    if (m.listResponseMessage?.singleSelectReply?.selectedRowId) {
        return m.listResponseMessage.singleSelectReply.selectedRowId.trim();
    }
    if (m.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson) {
        try {
            const p = JSON.parse(m.interactiveResponseMessage.nativeFlowResponseMessage.paramsJson);
            if (p?.id) return String(p.id).trim();
        } catch {}
    }
    return "";
}

function formatUptime(ms) {
    const sec = Math.floor(ms / 1000);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${h}h ${m}m ${s}s`;
}

function convertVideoToMp3(inputBuffer) {
    return new Promise((resolve) => {
        const tmpIn = path.join(os.tmpdir(), `rahul-in-${Date.now()}-${Math.random().toString(36).slice(2)}.mp4`);
        const tmpOut = path.join(os.tmpdir(), `rahul-out-${Date.now()}-${Math.random().toString(36).slice(2)}.mp3`);
        fs.writeFileSync(tmpIn, inputBuffer);

        const proc = spawn("ffmpeg", [
            "-y",
            "-i", tmpIn,
            "-vn",
            "-acodec", "libmp3lame",
            "-ab", "128k",
            tmpOut,
        ]);

        proc.on("error", () => {
            try { fs.unlinkSync(tmpIn); } catch {}
            resolve(null);
        });

        proc.on("close", (code) => {
            try { fs.unlinkSync(tmpIn); } catch {}
            if (code === 0 && fs.existsSync(tmpOut)) {
                const buf = fs.readFileSync(tmpOut);
                try { fs.unlinkSync(tmpOut); } catch {}
                resolve(buf);
            } else {
                try { fs.unlinkSync(tmpOut); } catch {}
                resolve(null);
            }
        });
    });
}

// ===================== SESSION LOADER (ENV-BACKED) =====================
async function hydrateSessionFromEnv() {
    ensureDir(CONFIG.AUTH_DIR);
    const credsPath = path.join(CONFIG.AUTH_DIR, "creds.json");
    if (fs.existsSync(credsPath)) return;

    const sid = CONFIG.SESSION_ID;
    const prefix = ["RAHUL", "AI"].join("-") + "~";
    const shortPrefix = ["RAHUL", "AI", "S"].join("-") + "~";
    if (!sid || !sid.startsWith(prefix)) return;

    if (sid.startsWith(shortPrefix)) {
        const token = sid.slice(shortPrefix.length).trim();
        try {
            const r = await fetch(`${CONFIG.PAIR_API_URL}/session/${encodeURIComponent(token)}`);
            if (r.ok) {
                const json = await r.json();
                if (json?.data) {
                    const raw = zlib.inflateRawSync(Buffer.from(json.data, "base64url"));
                    fs.writeFileSync(credsPath, raw);
                    console.log("[SESSION] Hydrated from short session token.");
                }
            }
        } catch (err) {
            console.log("[SESSION] Short session hydrate failed:", err?.message || err);
        }
        return;
    }

    const payload = sid.slice(prefix.length).trim();
    if (!payload.includes("#")) return;

    try {
        const megaMod = await import("megajs");
        const File = megaMod.File || megaMod.default?.File;
        if (!File) return;
        const file = File.fromURL(`https://mega.nz/file/${payload}`);
        await file.loadAttributes();
        const buf = await file.downloadBuffer();
        fs.writeFileSync(credsPath, buf);
        console.log("[SESSION] Hydrated creds.json from MEGA.");
    } catch (err) {
        console.log("[SESSION] MEGA hydrate skipped/failed:", err?.message || err);
    }
}

// ===================== 100 UNIQUE MENU STYLES =====================
const MENU_THEMES = [
    ["⚡", "╔", "═", "╗", "║", "╚", "╝", "CYBER"],
    ["🔥", "┏", "━", "┓", "┃", "┗", "┛", "BLAZE"],
    ["👑", "╭", "─", "╮", "│", "╰", "╯", "ROYAL"],
    ["🌹", "◈", "┄", "◈", "┆", "◈", "◈", "ROSE"],
    ["💎", "❖", "═", "❖", "║", "❖", "❖", "DIAMOND"],
    ["🛸", "┌", "─", "┐", "│", "└", "┘", "ORBIT"],
    ["🌸", "✿", "┈", "✿", "⋮", "✿", "✿", "SAKURA"],
    ["💯", "▰", "▬", "▰", "▮", "▰", "▰", "ULTRA"],
    ["💥", "✦", "═", "✦", "┃", "✦", "✦", "NOVA"],
    ["🤖", "╠", "═", "╣", "║", "╚", "╝", "MATRIX"],
];

function getMenuTheme(styleNum) {
    const idx = ((Number(styleNum) || 1) - 1 + 100) % 100;
    const base = MENU_THEMES[idx % MENU_THEMES.length];
    const badges = ["PRO", "MAX", "X", "NEO", "CORE", "LITE", "VORTEX", "PULSE", "ZEN", "APEX"];
    const tag = badges[Math.floor(idx / 10) % badges.length];
    return {
        id: idx + 1,
        icon: base[0],
        tl: base[1],
        h: base[2],
        tr: base[3],
        v: base[4],
        bl: base[5],
        br: base[6],
        name: `${base[7]}-${tag} #${idx + 1}`,
    };
}

function buildMenuByStyle(styleNum, sizeOverride = null, user = "") {
    const mem = process.memoryUsage();
    const ramMb = (mem.rss / 1024 / 1024).toFixed(1);
    const heapPct = mem.heapTotal ? Math.round((mem.heapUsed / mem.heapTotal) * 100) : 0;
    const now = new Date();
    const date = now.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
    const time = now.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true });
    const descriptions = {};
    for (const [cmdName, p] of plugins.entries()) {
        if (p?.desc && !descriptions[cmdName]) descriptions[cmdName] = p.desc;
    }
    const baseMenu = renderMenu({
        style: styleNum,
        size: sizeOverride || settings.menuSize,
        themeName: getMenuTheme(styleNum).name,
        name: CONFIG.BOT_NAME,
        owner: CONFIG.OWNER_NAME,
        footer: CONFIG.FOOTER,
        user,
        mode: settings.mode,
        uptime: formatUptime(Date.now() - startTime),
        ramMb,
        heapPct,
        date,
        time,
        prefix: CONFIG.PREFIX,
        downloads: commandList,
        categories: pluginCategories,
        descriptions,
    });
    return `${baseMenu}\n\n${CONFIG.FOOTER}`;
}

function buildSettingsText() {
    const flag = (v) => (v ? "ON ✅" : "OFF ❌");
    return [
        `⚙️ *${CONFIG.BOT_NAME} SETTINGS*`,
        `━━━━━━━━━━━━━━━━━━━━`,
        `• *Owner:* ${CONFIG.OWNER_NAME}`,
        `• *Mode:* ${settings.mode.toUpperCase()}`,
        `• *Menu Style:* #${settings.menuStyle} / 100`,
        `• *Menu Size:* ${settings.menuSize.toUpperCase()}`,
        `• *AutoStatusView:* ${flag(settings.autostatusview)}`,
        `• *AlwaysOnline:* ${flag(settings.alwaysonline)}`,
        `• *AutoDL (Chat Only):* ${flag(settings.autodl)}`,
        `• *AutoReact:* ${flag(settings.autoreact)}`,
        `• *AutoBGM:* ${flag(settings.autobgm)}`,
        `• *AntiViewOnce:* ${flag(settings.antiviewonce)}`,
        `━━━━━━━━━━━━━━━━━━━━`,
        `Use \`${CONFIG.PREFIX}<feature> on|off\` to toggle.`,
        CONFIG.FOOTER,
    ].join("\n");
}

// ===================== AUTODL HELPER =====================
function extractFirstUrl(text = "") {
    const m = text.match(/https?:\/\/[^\s]+/i);
    return m ? m[0].replace(/[)>\].,]+$/, "") : null;
}

async function fetchMediaFromUrl(url) {
    try {
        const m = await resolveMedia("alldown", "url", url);
        return m.type === "video" ? m : null;
    } catch {
        return null;
    }
}

// ===================== RECONNECT & KEEPALIVE =====================
function scheduleReconnect(reasonCode) {
    if (reconnectTimer) return;
    reconnectAttempts += 1;
    const delayMs = Math.min(2000 * Math.pow(1.5, Math.min(reconnectAttempts - 1, 5)), 15000);
    console.log(`[${CONFIG.BOT_NAME}] Reconnecting in ${Math.round(delayMs / 1000)}s (code: ${reasonCode}, attempt: ${reconnectAttempts})`);
    reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        startBot().catch((err) => {
            console.log("[RECONNECT] Failed:", err?.message || err);
            scheduleReconnect("retry");
        });
    }, delayMs);
}

function startKeepAlive() {
    if (keepAliveTimer) clearInterval(keepAliveTimer);
    keepAliveTimer = setInterval(() => {
        if (isConnected && activeSock && settings.alwaysonline) {
            activeSock.sendPresenceUpdate("available").catch(() => {});
        }
    }, 45000);
}

// ===================== MAIN SOCKET =====================
async function startBot() {
    if (isStarting) return;
    isStarting = true;

    try {
        await hydrateSessionFromEnv();

        if (activeSock) {
            try { activeSock.ev.removeAllListeners(); } catch {}
            try { activeSock.ws?.close(); } catch {}
            activeSock = null;
        }

        const { state, saveCreds } = await useMultiFileAuthState(CONFIG.AUTH_DIR);
        let version;
        try {
            ({ version } = await fetchLatestBaileysVersion());
        } catch {}

        const sock = makeWASocket({
            ...(version ? { version } : {}),
            auth: {
                creds: state.creds,
                keys: makeCacheableSignalKeyStore(state.keys, logger),
            },
            logger,
            printQRInTerminal: false,
            browser: Browsers.ubuntu("Chrome"),
            markOnlineOnConnect: settings.alwaysonline,
            syncFullHistory: false,
            connectTimeoutMs: 60000,
            defaultQueryTimeoutMs: 60000,
            keepAliveIntervalMs: 25000,
        });

        activeSock = sock;
        sock.ev.on("creds.update", saveCreds);

        let startupSent = false;

        sock.ev.on("connection.update", async ({ connection, lastDisconnect, qr }) => {
            if (qr && CLI_PAIR_NUMBER && !state.creds.registered && !cliPairRequested) {
                cliPairRequested = true;
                try {
                    const code = await sock.requestPairingCode(CLI_PAIR_NUMBER);
                    lastPairCode = code;
                    const formatted = code.match(/.{1,4}/g)?.join("-") || code;
                    console.log(`\n========================================`);
                    console.log(`[PAIR] App    : ${targetApp === "business" ? "WhatsApp Business" : "WhatsApp"}`);
                    console.log(`[PAIR] Number : ${CLI_PAIR_NUMBER}`);
                    console.log(`[PAIR] CODE   : ${formatted}`);
                    console.log(`========================================\n`);
                } catch (err) {
                    cliPairRequested = false;
                    console.log(`[PAIR] Failed for ${CLI_PAIR_NUMBER}:`, err?.message || err);
                }
            }

            if (connection === "open") {
                isConnected = true;
                isStarting = false;
                reconnectAttempts = 0;
                if (reconnectTimer) {
                    clearTimeout(reconnectTimer);
                    reconnectTimer = null;
                }
                startKeepAlive();
                printLedBanner(Math.floor(Date.now() / 1000) % 8, "ONLINE");
                console.log(`[${CONFIG.BOT_NAME}] Connected successfully! (${targetApp === "business" ? "WhatsApp Business" : "WhatsApp"})`);

                if (settings.alwaysonline) {
                    try { await sock.sendPresenceUpdate("available"); } catch {}
                }

                if (!startupSent) {
                    startupSent = true;
                    const ownerJid = normalizeJid(sock.user?.id || "");
                    if (ownerJid) {
                        const caption = [
                            `🚀 *${CONFIG.BOT_NAME} IS ONLINE*`,
                            `👑 Owner: ${CONFIG.OWNER_NAME}`,
                            `📱 App: ${targetApp === "business" ? "WhatsApp Business" : "WhatsApp"}`,
                            `🔹 Prefix: ${CONFIG.PREFIX}`,
                            `🎨 Menu Style: #${settings.menuStyle}/100 (${settings.menuSize})`,
                            `⚙️ Mode: ${settings.mode.toUpperCase()}`,
                            `Type *${CONFIG.PREFIX}menu* to start.`,
                            CONFIG.FOOTER,
                        ].join("\n");

                        try {
                            await sock.sendMessage(ownerJid, { image: { url: CONFIG.STARTUP_IMAGE }, caption });
                        } catch {
                            await sock.sendMessage(ownerJid, { text: caption }).catch(() => {});
                        }
                    }
                }
            }

            if (connection === "close") {
                isConnected = false;
                isStarting = false;
                const code =
                    lastDisconnect?.error?.output?.statusCode ??
                    lastDisconnect?.error?.statusCode ??
                    null;
                const loggedOut = code === DisconnectReason.loggedOut || code === 401;
                printLedBanner(Math.floor(Date.now() / 1000) % 8, `RECONN-${code || "ERR"}`);
                console.log(`[${CONFIG.BOT_NAME}] Disconnected (${code})`);

                if (loggedOut) {
                    console.log(`[${CONFIG.BOT_NAME}] Logged out (401). Clearing auth dir so you can re-link cleanly.`);
                    try { fs.rmSync(CONFIG.AUTH_DIR, { recursive: true, force: true }); } catch {}
                    cliPairRequested = false;
                    return;
                }
                scheduleReconnect(code);
            }
        });

        sock.ev.on("messages.upsert", async ({ messages, type }) => {
            if (type !== "notify") return;
            for (const msg of messages || []) {
                if (!msg?.message) continue;
                try {
                    await handleIncomingMessage(sock, msg);
                } catch (err) {
                    console.log("[MSG] Handler error:", err?.message || err);
                }
            }
        });

        async function handleIncomingMessage(sock, msg) {
            const remoteJid = msg.key.remoteJid || "";
            const isStatus = remoteJid === "status@broadcast";
            const senderJid = normalizeJid(msg.key.fromMe ? sock.user?.id : (msg.key.participant || remoteJid));
            const body = extractText(msg);

            // 1) Auto Status View
            if (isStatus && settings.autostatusview) {
                try {
                    await sock.readMessages([msg.key]);
                } catch {}
                return;
            }

            // Always-online presence tick
            if (settings.alwaysonline) {
                sock.sendPresenceUpdate("available").catch(() => {});
            }

            // 2) Auto React (skip status)
            if (!isStatus && settings.autoreact && !msg.key.fromMe) {
                const pick = AUTO_REACT_EMOJIS[Math.floor(Math.random() * AUTO_REACT_EMOJIS.length)];
                sock.sendMessage(remoteJid, { react: { text: pick, key: msg.key } }).catch(() => {});
            }

            // 2.5) Auto Anti-ViewOnce (when enabled, forward revealed media to owner DM)
            if (!isStatus && settings.antiviewonce && !msg.key.fromMe) {
                const vo = extractViewOnceMedia(msg.message);
                const ownerJid = normalizeJid(sock.user?.id || "");
                if (vo && ownerJid) {
                    try {
                        const buf = await downloadMediaBuffer(vo.message, vo.type);
                        const fromLabel = (msg.pushName || senderJid.split("@")[0] || "Unknown");
                        const payload = buildViewOncePayload(vo, buf, `🔓 *Anti-ViewOnce* from *${fromLabel}*`);
                        await sock.sendMessage(ownerJid, payload);
                    } catch (err) {
                        console.log("[VV] Auto reveal failed:", err?.message || err);
                    }
                }
            }

            // 3) Status Reply Media Sender ("send", "sent", "give" -> Video/Image + MP3, NO caption)
            const quotedStatus = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
            const isReplyToStatus =
                !isStatus &&
                Boolean(quotedStatus) &&
                (msg.message?.extendedTextMessage?.contextInfo?.remoteJid === "status@broadcast" ||
                    Boolean(quotedStatus.videoMessage || quotedStatus.imageMessage));

            if (isReplyToStatus && /^(send|sent|give)$/i.test(body.trim())) {
                try {
                    if (quotedStatus.videoMessage) {
                        const stream = await downloadContentFromMessage(quotedStatus.videoMessage, "video");
                        const chunks = [];
                        for await (const chunk of stream) chunks.push(chunk);
                        const videoBuf = Buffer.concat(chunks);

                        await sock.sendMessage(remoteJid, { video: videoBuf }, { quoted: msg });

                        const mp3Buf = await convertVideoToMp3(videoBuf);
                        if (mp3Buf) {
                            await sock.sendMessage(remoteJid, {
                                audio: mp3Buf,
                                mimetype: "audio/mpeg",
                                ptt: false,
                            }, { quoted: msg });
                        }
                    } else if (quotedStatus.imageMessage) {
                        const stream = await downloadContentFromMessage(quotedStatus.imageMessage, "image");
                        const chunks = [];
                        for await (const chunk of stream) chunks.push(chunk);
                        const imgBuf = Buffer.concat(chunks);

                        await sock.sendMessage(remoteJid, { image: imgBuf }, { quoted: msg });
                    }
                } catch (err) {
                    await sock.sendMessage(remoteJid, {
                        text: `❌ Status media send failed: ${err?.message || "error"}\n${CONFIG.FOOTER}`,
                    }, { quoted: msg }).catch(() => {});
                }
                return;
            }

            // 4) Auto BGM (when enabled in chat)
            if (!isStatus && settings.autobgm && !body.startsWith(CONFIG.PREFIX) && !msg.key.fromMe) {
                if (Math.random() < 0.15) {
                    await sock.sendMessage(remoteJid, { text: `🎵 *${CONFIG.BOT_NAME}* AutoBGM active!\n${CONFIG.FOOTER}` }).catch(() => {});
                }
            }

            // 5) AutoDL (ONLY in normal chats, NEVER on status@broadcast)
            if (!isStatus && settings.autodl && !body.startsWith(CONFIG.PREFIX)) {
                const url = extractFirstUrl(body);
                if (url && /(instagram\.com|fb\.watch|facebook\.com|youtu\.be|youtube\.com|tiktok\.com|twitter\.com|x\.com)/i.test(url)) {
                    try {
                        const media = await fetchMediaFromUrl(url);
                        if (media?.buffer) {
                            await sock.sendMessage(remoteJid, {
                                video: media.buffer,
                                caption: `📥 *${CONFIG.BOT_NAME}* AutoDL\n${CONFIG.FOOTER}`,
                            }, { quoted: msg });

                            const mp3Buf = await convertVideoToMp3(media.buffer);
                            if (mp3Buf) {
                                await sock.sendMessage(remoteJid, {
                                    audio: mp3Buf,
                                    mimetype: "audio/mpeg",
                                }, { quoted: msg });
                            }
                        }
                    } catch {}
                }
            }

            // 6) Prefix Commands
            if (!body.startsWith(CONFIG.PREFIX)) return;

            const botJid = normalizeJid(sock.user?.id || "");
            const botLid = normalizeJid(sock.user?.lid || "");
            const isOwner = Boolean(
                msg.key.fromMe ||
                (botJid && senderJid === botJid) ||
                (botLid && senderJid === botLid)
            );
            if (settings.mode === "private" && !isOwner) return;

            const withoutPrefix = body.slice(CONFIG.PREFIX.length).trim();
            const [cmdRaw, ...args] = withoutPrefix.split(/\s+/);
            const cmd = (cmdRaw || "").toLowerCase();
            const query = args.join(" ").trim();

            const reply = (text) => sock.sendMessage(remoteJid, { text }, { quoted: msg });

            const plugin = plugins.get(cmd);
            if (plugin) {
                try {
                    await plugin.run({ sock, jid: remoteJid, msg, query, args, reply, isOwner, prefix: CONFIG.PREFIX, botName: CONFIG.BOT_NAME, ownerName: CONFIG.OWNER_NAME, footer: CONFIG.FOOTER });
                } catch (err) {
                    await reply(`❌ ${cmd}: ${err.message}\n${CONFIG.FOOTER}`).catch(() => {});
                }
                return;
            }

            switch (cmd) {
                case "menu": {
                    const senderName = typeof msg.pushName === "string" ? msg.pushName.trim() : "";
                    const text = buildMenuByStyle(settings.menuStyle, null, senderName);
                    if (settings.menuSize === "small") {
                        await reply(text);
                    } else {
                        try {
                            await sock.sendMessage(remoteJid, { image: { url: CONFIG.MENU_IMAGE }, caption: text }, { quoted: msg });
                        } catch {
                            await reply(text);
                        }
                    }
                    break;
                }

                case "menu2": {
                    const senderName = typeof msg.pushName === "string" ? msg.pushName.trim() : "";
                    const style2 = ((settings.menuStyle % 100) + 1);
                    const text = buildMenuByStyle(style2, "big", senderName);
                    try {
                        await sock.sendMessage(remoteJid, { image: { url: CONFIG.MENU_IMAGE }, caption: text }, { quoted: msg });
                    } catch {
                        await reply(text);
                    }
                    break;
                }

                case "menustyle": {
                    const arg = (args[0] || "").toLowerCase();
                    if (!arg) {
                        return reply(`Current: #${settings.menuStyle}/100. Usage: ${CONFIG.PREFIX}menustyle <1-100|random>\n${CONFIG.FOOTER}`);
                    }
                    if (arg === "random") {
                        settings.menuStyle = Math.floor(Math.random() * 100) + 1;
                    } else {
                        const num = Number(arg);
                        if (!Number.isInteger(num) || num < 1 || num > 100) {
                            return reply(`Choose between 1 and 100 (or random).\n${CONFIG.FOOTER}`);
                        }
                        settings.menuStyle = num;
                    }
                    saveSettings(settings);
                    await reply(`✅ Menu style set to *#${settings.menuStyle}* (${getMenuTheme(settings.menuStyle).name})\n${CONFIG.FOOTER}`);
                    break;
                }

                case "menusize": {
                    const sz = (args[0] || "").toLowerCase();
                    if (!["small", "default", "big"].includes(sz)) {
                        return reply(`Usage: ${CONFIG.PREFIX}menusize small | default | big\n${CONFIG.FOOTER}`);
                    }
                    settings.menuSize = sz;
                    saveSettings(settings);
                    await reply(`✅ Menu size set to *${sz.toUpperCase()}*\n${CONFIG.FOOTER}`);
                    break;
                }

                case "vv":
                case "vo":
                case "rvo":
                case "viewonce": {
                    const ctx = unwrapMessage(msg.message)?.extendedTextMessage?.contextInfo;
                    const quotedMsg = ctx?.quotedMessage;
                    if (!quotedMsg) {
                        return reply(`Reply to a *View Once* photo/video/audio with *${CONFIG.PREFIX}vv*\n(Use *${CONFIG.PREFIX}vv dm* to send privately to owner)\n${CONFIG.FOOTER}`);
                    }
                    const vo = extractViewOnceMedia(quotedMsg);
                    if (!vo) {
                        return reply(`❌ Replied message View Once media nahi hai.\n${CONFIG.FOOTER}`);
                    }
                    try {
                        const buf = await downloadMediaBuffer(vo.message, vo.type);
                        const toDm = ["dm", "me", "private"].includes((args[0] || "").toLowerCase());
                        const targetJid = toDm ? normalizeJid(sock.user?.id || remoteJid) : remoteJid;
                        const payload = buildViewOncePayload(vo, buf, toDm ? `🔓 *${CONFIG.BOT_NAME}* — View Once (Saved)` : "");
                        await sock.sendMessage(targetJid, payload, toDm ? {} : { quoted: msg });
                        if (toDm && targetJid !== remoteJid) {
                            await reply(`✅ View Once media saved to owner DM.\n${CONFIG.FOOTER}`);
                        }
                    } catch (err) {
                        await reply(`❌ View Once reveal failed: ${err?.message || "error"}\n${CONFIG.FOOTER}`);
                    }
                    break;
                }

                case "mp3": {
                    const quotedCtx = unwrapMessage(msg.message)?.extendedTextMessage?.contextInfo?.quotedMessage;
                    const quotedVideo =
                        unwrapMessage(quotedCtx)?.videoMessage ||
                        unwrapMessage(msg.message)?.videoMessage;
                    if (!quotedVideo) {
                        return reply(`Reply to a video with ${CONFIG.PREFIX}mp3\n${CONFIG.FOOTER}`);
                    }
                    try {
                        const stream = await downloadContentFromMessage(quotedVideo, "video");
                        const chunks = [];
                        for await (const chunk of stream) chunks.push(chunk);
                        const videoBuf = Buffer.concat(chunks);
                        const mp3Buf = await convertVideoToMp3(videoBuf);
                        if (!mp3Buf) {
                            return reply(`❌ MP3 conversion failed (check ffmpeg).\n${CONFIG.FOOTER}`);
                        }
                        await sock.sendMessage(remoteJid, {
                            audio: mp3Buf,
                            mimetype: "audio/mpeg",
                            ptt: false,
                        }, { quoted: msg });
                    } catch (err) {
                        await reply(`❌ MP3 error: ${err?.message || "error"}\n${CONFIG.FOOTER}`);
                    }
                    break;
                }

                case "settings": {
                    await reply(buildSettingsText());
                    break;
                }

                case "ping": {
                    const t0 = Date.now();
                    const sent = await reply("🏓 Pinging...");
                    const lat = Date.now() - t0;
                    await sock.sendMessage(remoteJid, {
                        text: `⚡ *${CONFIG.BOT_NAME} Pong!*\n📶 Speed: *${lat}ms*\n${CONFIG.FOOTER}`,
                        edit: sent?.key,
                    }).catch(() => reply(`⚡ *${CONFIG.BOT_NAME} Pong!*\n📶 Speed: *${lat}ms*\n${CONFIG.FOOTER}`));
                    break;
                }

                case "ping2": {
                    const mem = (process.memoryUsage().rss / 1024 / 1024).toFixed(1);
                    await reply(
                        `🛰️ *${CONFIG.BOT_NAME} DIAGNOSTICS*\n` +
                        `• Owner: ${CONFIG.OWNER_NAME}\n` +
                        `• Uptime: ${formatUptime(Date.now() - startTime)}\n` +
                        `• RAM: ${mem} MB\n` +
                        `• Mode: ${settings.mode.toUpperCase()}\n` +
                        `• Menu: #${settings.menuStyle} (${settings.menuSize})\n` +
                        `• Prefix: ${CONFIG.PREFIX}\n` +
                        `${CONFIG.FOOTER}`
                    );
                    break;
                }

                case "mode": {
                    const nextMode = (args[0] || "").toLowerCase();
                    if (!["public", "private"].includes(nextMode)) {
                        return reply(`Usage: ${CONFIG.PREFIX}mode public | private\n${CONFIG.FOOTER}`);
                    }
                    settings.mode = nextMode;
                    saveSettings(settings);
                    await reply(`✅ Mode set to *${nextMode.toUpperCase()}*\n${CONFIG.FOOTER}`);
                    break;
                }

                case "autostatusview":
                case "alwaysonline":
                case "autodl":
                case "autoreact":
                case "autobgm":
                case "antiviewonce": {
                    const stateArg = (args[0] || "").toLowerCase();
                    if (!["on", "off"].includes(stateArg)) {
                        return reply(`Usage: ${CONFIG.PREFIX}${cmd} on | off\n${CONFIG.FOOTER}`);
                    }
                    settings[cmd] = stateArg === "on";
                    saveSettings(settings);

                    if (cmd === "alwaysonline") {
                        await sock.sendPresenceUpdate(settings.alwaysonline ? "available" : "unavailable").catch(() => {});
                    }
                    await reply(`✅ *${cmd}* is now *${stateArg.toUpperCase()}*\n${CONFIG.FOOTER}`);
                    break;
                }

                case "play":
                case "song": {
                    if (!query) return reply(`Usage: ${CONFIG.PREFIX}${cmd} <song name>\n${CONFIG.FOOTER}`);
                    await reply(`🎶 Searching *${query}* on ${CONFIG.BOT_NAME}...`);
                    try {
                        const searchUrl = `https://yt-search-api.vercel.app/api?q=${encodeURIComponent(query)}`;
                        const r = await fetch(searchUrl);
                        const j = await r.json().catch(() => ({}));
                        const top = j?.results?.[0] || j?.data?.[0];
                        if (!top?.url) {
                            return reply(`🔎 Found query: *${query}* (Configure audio API for direct MP3 stream).\n${CONFIG.FOOTER}`);
                        }
                        await sock.sendMessage(remoteJid, {
                            text: `🎧 *${top.title || query}*\n🔗 ${top.url}\n${CONFIG.FOOTER}`,
                        }, { quoted: msg });
                    } catch {
                        await reply(`❌ Could not fetch *${query}* right now.\n${CONFIG.FOOTER}`);
                    }
                    break;
                }

                case "image": {
                    if (!query) return reply(`Usage: ${CONFIG.PREFIX}image <prompt>\n${CONFIG.FOOTER}`);
                    const imgUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(query)}?nologo=true`;
                    try {
                        await sock.sendMessage(remoteJid, {
                            image: { url: imgUrl },
                            caption: `🖼️ *${CONFIG.BOT_NAME}* — ${query}\n${CONFIG.FOOTER}`,
                        }, { quoted: msg });
                    } catch {
                        await reply(`❌ Image generation failed for: ${query}\n${CONFIG.FOOTER}`);
                    }
                    break;
                }

                case "send": {
                    if (!isOwner) return;
                    const targetNum = args[0] || "";
                    const textToSend = args.slice(1).join(" ").trim();
                    if (!targetNum || !textToSend) {
                        return reply(`Usage: ${CONFIG.PREFIX}send <number> <message>\n${CONFIG.FOOTER}`);
                    }
                    try {
                        const targetJid = await resolveRecipientJid(sock, targetNum);
                        await sock.sendMessage(targetJid, { text: textToSend });
                        await reply(`✅ Sent to *${targetJid.replace("@s.whatsapp.net", "")}*\n${CONFIG.FOOTER}`);
                    } catch (err) {
                        await reply(`❌ Send failed: ${err?.message || "error"}\n${CONFIG.FOOTER}`);
                    }
                    break;
                }

                case "pair": {
                    await reply(`🔐 ${CONFIG.BOT_NAME} pairing website se hoti hai (server ka URL kholo).\n📱 Supports: *WhatsApp* & *WhatsApp Business*\n${CONFIG.FOOTER}`);
                    break;
                }

                default:
                    break;
            }
        }
    } catch (err) {
        isStarting = false;
        console.log("[BOOT] Error:", err?.message || err);
        scheduleReconnect("boot");
    }
}

process.on("uncaughtException", (err) => {
    console.log("[UNCAUGHT]", err?.message || err);
});

process.on("unhandledRejection", (err) => {
    console.log("[UNHANDLED]", err?.message || err);
});

await loadPlugins();
startHealthServer();
printLedBanner(0, "BOOTING");
startBot();
