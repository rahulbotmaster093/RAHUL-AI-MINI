import { getApiConfig, callApi } from "../api-config.js";

const MAX_BYTES = 90 * 1024 * 1024;
const DIV = "────────────────";
const FOOTER = "powered by rahul master";

function getPakidev() {
    const cfg = getApiConfig("pakidev");
    if (!cfg.baseUrl) throw new Error("PAKIDEV_API_URL not configured");
    if (!cfg.apiKey) throw new Error("PAKIDEV_API_KEY missing in .env");
    return cfg;
}

async function pakidevGet(endpoint, params = {}, timeoutMs = 60000) {
    const { baseUrl, apiKey, header } = getPakidev();
    const qs = new URLSearchParams(params).toString();
    const url = `${baseUrl}/${endpoint}${qs ? `?${qs}` : ""}`;
    return callApi(url, { apiKey, header, timeoutMs });
}

function findFirstUrl(data, patterns = [/\.(mp4|mov|webm|m4a|mp3|jpe?g|png|webp)(\?|$)/i]) {
    const candidates = [];
    (function walk(v, key = "") {
        if (typeof v === "string") {
            if (!/^https?:\/\//i.test(v)) return;
            if (/thumb|avatar|profile|logo|icon|cover/i.test(key) && patterns.every((p) => !/thumb|avatar/.test(String(p)))) {
                candidates.push({ url: v, key, score: 1 });
                return;
            }
            let score = 2;
            if (patterns.some((p) => p.test(v))) score += 5;
            if (/video|mp4|download|media|image|img|audio|mp3|^url$|hd|sd|link|result|output/i.test(key)) score += 4;
            if (/no_?watermark|nowm|hd/i.test(key)) score += 2;
            candidates.push({ url: v, key, score });
        } else if (v && typeof v === "object") {
            for (const [k, x] of Object.entries(v)) {
                walk(x, Array.isArray(v) ? key : k);
            }
        }
    })(data, "");
    return candidates.sort((a, b) => b.score - a.score)[0] || null;
}

function guessMediaType(url, key = "", mime = "") {
    if (mime.startsWith("video/") || /\.(mp4|mov|webm)(\?|$)/i.test(url) || /video|mp4|reel/i.test(key)) return "video";
    if (mime.startsWith("audio/") || /\.(mp3|m4a|ogg|wav)(\?|$)/i.test(url) || /audio|mp3|music/i.test(key)) return "audio";
    if (mime.startsWith("image/") || /\.(jpe?g|png|webp)(\?|$)/i.test(url) || /image|img|photo|pic/i.test(key)) return "image";
    return "video";
}

async function fetchBufferSafe(url, timeoutMs = 120000) {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`Media HTTP ${res.status}`);
    const len = Number(res.headers.get("content-length") || 0);
    if (len > MAX_BYTES) throw new Error("File is larger than 90 MB");
    const mime = res.headers.get("content-type") || "";
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length > MAX_BYTES) throw new Error("File is larger than 90 MB");
    return { buffer, mime };
}

function formatCard(title, rows = [], footer = "") {
    const lines = [`*${title}*`, DIV, ...rows.filter(Boolean)];
    const finalFooter = [footer, FOOTER].filter(Boolean).join("\n");
    lines.push(DIV, finalFooter);
    return lines.join("\n");
}

function extractTitle(data) {
    const d = data?.data ?? data;
    return d?.title || d?.caption || d?.name || d?.desc || "";
}

function extractJobId(data) {
    const d = data?.data ?? data;
    return d?.id || d?.jobId || d?.job_id || d?.taskId || d?.task_id || "";
}

async function sendFromMediaResult({ sock, jid, msg, reply, res, title, botName, defaultType = "video" }) {
    if (res.kind === "media") {
        const type = guessMediaType("", "", res.contentType) || defaultType;
        const payload = type === "audio"
            ? { audio: res.buffer, mimetype: res.contentType || "audio/mpeg" }
            : { [type]: res.buffer, caption: formatCard(title, [`• *By:* ${botName || "RAHUL AI MINI"}`]) };
        await sock.sendMessage(jid, payload, { quoted: msg });
        return true;
    }

    const body = res.data;
    if (body?.ok === false) throw new Error(body?.message || body?.error || "API returned error");
    const payloadData = body?.data ?? body;

    // Base64 image support
    const b64 = payloadData?.base64 || payloadData?.b64_json || payloadData?.image_base64;
    if (typeof b64 === "string" && b64.length > 100) {
        const cleanB64 = b64.replace(/^data:image\/\w+;base64,/, "");
        const buffer = Buffer.from(cleanB64, "base64");
        await sock.sendMessage(jid, {
            image: buffer,
            caption: formatCard(title, [`• *By:* ${botName || "RAHUL AI MINI"}`]),
        }, { quoted: msg });
        return true;
    }

    const best = findFirstUrl(payloadData);
    if (!best) return false;

    const mediaTitle = extractTitle(body);
    const { buffer, mime } = await fetchBufferSafe(best.url);
    if (/text|json/i.test(mime)) {
        await reply(formatCard(title, [mediaTitle ? `• *Title:* ${mediaTitle.slice(0, 120)}` : "", `• *Link:* ${best.url}`]));
        return true;
    }
    const type = guessMediaType(best.url, best.key, mime) || defaultType;
    const rows = [];
    if (mediaTitle) rows.push(`• *Title:* ${mediaTitle.slice(0, 120)}`);
    rows.push(`• *Type:* ${type.toUpperCase()}`);
    rows.push(`• *By:* ${botName || "RAHUL AI MINI"}`);

    const content = type === "audio"
        ? { audio: buffer, mimetype: mime.startsWith("audio/") ? mime : "audio/mpeg" }
        : { [type]: buffer, caption: formatCard(title, rows) };

    await sock.sendMessage(jid, content, { quoted: msg });
    return true;
}

// ===================== 1) CHANNEL REACT =====================
const chreact = {
    name: "chreact",
    aliases: ["channelreact", "chr"],
    category: "CHANNEL",
    desc: "React to WA channel post",
    async run({ query, reply, prefix, botName }) {
        const name = botName || "RAHUL AI MINI";
        if (!query || !/whatsapp\.com\/channel\//i.test(query)) {
            return reply(formatCard("CHANNEL REACT", [
                `• *Usage:* ${prefix}chreact <channel_post_url>`,
                `• *Example:* ${prefix}chreact https://whatsapp.com/channel/.../1`,
            ]));
        }
        await reply("⏳ Sending channel reaction...");
        try {
            const res = await pakidevGet("channelreact", { url: query });
            const d = res.data?.data ?? res.data;
            if (res.data?.ok === false) throw new Error(res.data?.message || res.data?.error || "Failed");
            const rows = [
                `• *Status:* ${d?.status || (res.data?.ok ? "Done ✅" : "Sent ✅")}`,
                d?.message ? `• *Info:* ${d.message}` : "",
                d?.reaction || d?.emoji ? `• *Reaction:* ${d.reaction || d.emoji}` : "",
                `• *URL:* ${query}`,
            ];
            await reply(formatCard(`${name} · CHANNEL REACT`, rows));
        } catch (err) {
            await reply(`❌ *chreact failed:* ${err.message}\n${FOOTER}`);
        }
    },
};

// ===================== 2) WA CHANNEL INFO =====================
const wach = {
    name: "wach",
    aliases: ["wachannel", "channelinfo"],
    category: "CHANNEL",
    desc: "WhatsApp channel info",
    async run({ sock, jid, msg, query, reply, prefix, botName }) {
        const name = botName || "RAHUL AI MINI";
        if (!query || !/whatsapp\.com\/channel\//i.test(query)) {
            return reply(formatCard("WA CHANNEL INFO", [
                `• *Usage:* ${prefix}wach <channel_url>`,
                `• *Example:* ${prefix}wach https://whatsapp.com/channel/0029Vb...`,
            ]));
        }
        await reply("⏳ Fetching channel info...");
        try {
            const res = await pakidevGet("wachannel", { url: query });
            if (res.data?.ok === false) throw new Error(res.data?.message || res.data?.error || "Not found");
            const d = res.data?.data ?? res.data ?? {};
            const desc = String(d.description || "").trim();
            const shortDesc = desc.length > 350 ? desc.slice(0, 350) + "…" : desc;
            const caption = formatCard(`${name} · WA CHANNEL`, [
                d.name ? `• *Name:* ${d.name}` : "",
                d.followers ? `• *Followers:* ${d.followers}` : "",
                d.code ? `• *Code:* ${d.code}` : "",
                shortDesc ? `\n${shortDesc}` : "",
            ]);
            if (d.image) {
                try {
                    const { buffer } = await fetchBufferSafe(d.image, 30000);
                    await sock.sendMessage(jid, { image: buffer, caption }, { quoted: msg });
                    return;
                } catch {}
            }
            await reply(caption);
        } catch (err) {
            await reply(`❌ *wach failed:* ${err.message}\n${FOOTER}`);
        }
    },
};

// ===================== 3) FANCY TEXT =====================
const fancy = {
    name: "fancy",
    aliases: ["fancytext", "font"],
    category: "TOOLS",
    desc: "Stylish unicode fonts",
    async run({ query, reply, prefix, botName }) {
        const name = botName || "RAHUL AI MINI";
        if (!query) {
            return reply(formatCard("FANCY TEXT", [
                `• *Usage:* ${prefix}fancy <text>`,
                `• *Example:* ${prefix}fancy RAHUL AI MINI`,
            ]));
        }
        try {
            const res = await pakidevGet("fancytext", { text: query });
            if (res.data?.ok === false) throw new Error(res.data?.message || res.data?.error || "Failed");
            const styles = res.data?.data?.styles ?? res.data?.styles ?? {};
            const entries = Object.entries(styles);
            if (!entries.length) {
                throw new Error("No styles returned");
            }
            const lines = entries.map(([label, val], i) => {
                const nice = label.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
                return `${i + 1}. *${nice}*\n   ${val}`;
            });
            await reply(formatCard(`${name} · FANCY TEXT`, lines, `Input: ${query}`));
        } catch (err) {
            await reply(`❌ *fancy failed:* ${err.message}\n${FOOTER}`);
        }
    },
};

// ===================== 4) ALL IN ONE DOWNLOADER =====================
const aio = {
    name: "aio",
    aliases: ["alldl", "dl2"],
    category: "DOWNLOAD",
    desc: "All-in-one downloader",
    async run({ sock, jid, msg, query, reply, prefix, botName }) {
        const name = botName || "RAHUL AI MINI";
        if (!query || !/^https?:\/\//i.test(query)) {
            return reply(formatCard("AIO DOWNLOADER", [
                `• *Usage:* ${prefix}aio <link>`,
                `• *Supports:* YT, IG, FB, TT, X, etc.`,
            ]));
        }
        await reply("⏳ Downloading via AIO...");
        try {
            const res = await pakidevGet("aio", { url: query }, 90000);
            const sent = await sendFromMediaResult({
                sock, jid, msg, reply, res, title: `${name} · AIO`, botName: name, defaultType: "video",
            });
            if (!sent) {
                await reply(formatCard(`${name} · AIO`, [JSON.stringify(res.data?.data ?? res.data, null, 2).slice(0, 1200)]));
            }
        } catch (err) {
            await reply(`❌ *aio failed:* ${err.message}\n${FOOTER}`);
        }
    },
};

// ===================== 5) INSTAGRAM (PAKIDEV) =====================
const instagram = {
    name: "instagram",
    aliases: ["igdl", "reel"],
    category: "DOWNLOAD",
    desc: "IG reel/post (Pakidev)",
    async run({ sock, jid, msg, query, reply, prefix, botName }) {
        const name = botName || "RAHUL AI MINI";
        if (!query || !/instagram\.com/i.test(query)) {
            return reply(formatCard("INSTAGRAM DL", [
                `• *Usage:* ${prefix}instagram <ig_url>`,
                `• *Aliases:* ${prefix}igdl, ${prefix}reel`,
            ]));
        }
        await reply("⏳ Downloading Instagram media...");
        try {
            const res = await pakidevGet("instagram", { url: query }, 90000);
            const sent = await sendFromMediaResult({
                sock, jid, msg, reply, res, title: `${name} · INSTAGRAM`, botName: name, defaultType: "video",
            });
            if (!sent) {
                await reply(formatCard(`${name} · INSTAGRAM`, [JSON.stringify(res.data?.data ?? res.data, null, 2).slice(0, 1200)]));
            }
        } catch (err) {
            await reply(`❌ *instagram failed:* ${err.message}\n${FOOTER}`);
        }
    },
};

// ===================== 6) AI IMAGE =====================
const aiimage = {
    name: "aiimage",
    aliases: ["aiimg", "genimg", "imagine"],
    category: "AI",
    desc: "Generate AI image",
    async run({ sock, jid, msg, query, reply, prefix, botName }) {
        const name = botName || "RAHUL AI MINI";
        if (!query) {
            return reply(formatCard("AI IMAGE", [
                `• *Usage:* ${prefix}aiimage <prompt>`,
                `• *Example:* ${prefix}aiimage a cat astronaut`,
            ]));
        }
        await reply("🎨 Generating AI image...");
        try {
            const res = await pakidevGet("aiimage", { prompt: query }, 120000);
            const sent = await sendFromMediaResult({
                sock, jid, msg, reply, res, title: `${name} · AI IMAGE`, botName: name, defaultType: "image",
            });
            if (!sent) {
                await reply(formatCard(`${name} · AI IMAGE`, [`• *Prompt:* ${query}`, JSON.stringify(res.data?.data ?? res.data).slice(0, 1000)]));
            }
        } catch (err) {
            await reply(`❌ *aiimage failed:* ${err.message}\n${FOOTER}`);
        }
    },
};

// ===================== 7) AI VIDEO =====================
const aivideo = {
    name: "aivideo",
    aliases: ["aivid", "genvid"],
    category: "AI",
    desc: "Generate AI video job",
    async run({ sock, jid, msg, query, reply, prefix, botName }) {
        const name = botName || "RAHUL AI MINI";
        if (!query) {
            return reply(formatCard("AI VIDEO", [
                `• *Usage:* ${prefix}aivideo <prompt>`,
                `• *Example:* ${prefix}aivideo a cat surfing at sunset`,
            ]));
        }
        await reply("🎬 Starting AI video job...");
        try {
            const res = await pakidevGet("aivideo", { prompt: query }, 120000);
            if (res.kind === "media" || findFirstUrl(res.data?.data ?? res.data, [/\.(mp4|mov|webm)(\?|$)/i])) {
                const sent = await sendFromMediaResult({
                    sock, jid, msg, reply, res, title: `${name} · AI VIDEO`, botName: name, defaultType: "video",
                });
                if (sent) return;
            }
            if (res.data?.ok === false) throw new Error(res.data?.message || res.data?.error || "Failed");
            const d = res.data?.data ?? res.data ?? {};
            const jobId = extractJobId(res.data);
            const rows = [
                `• *Prompt:* ${query}`,
                `• *Status:* ${d.status || "Queued ⏳"}`,
                jobId ? `• *Job ID:* \`${jobId}\`` : "",
            ];
            const footer = jobId ? `Check status:\n${prefix}aivstatus ${jobId}` : "";
            await reply(formatCard(`${name} · AI VIDEO`, rows, footer));
        } catch (err) {
            await reply(`❌ *aivideo failed:* ${err.message}\n${FOOTER}`);
        }
    },
};

// ===================== 8) AI VIDEO STATUS =====================
const aivstatus = {
    name: "aivstatus",
    aliases: ["aivideostatus", "vidstatus"],
    category: "AI",
    desc: "Check AI video status",
    async run({ sock, jid, msg, query, reply, prefix, botName }) {
        const name = botName || "RAHUL AI MINI";
        const jobId = query.trim();
        if (!jobId) {
            return reply(formatCard("AI VIDEO STATUS", [
                `• *Usage:* ${prefix}aivstatus <job_id>`,
            ]));
        }
        await reply("⏳ Checking AI video status...");
        try {
            const res = await pakidevGet("aivideo/status", { id: jobId }, 60000);
            if (res.kind === "media") {
                await sendFromMediaResult({
                    sock, jid, msg, reply, res, title: `${name} · AI VIDEO`, botName: name, defaultType: "video",
                });
                return;
            }
            if (res.data?.ok === false) throw new Error(res.data?.message || res.data?.error || "Failed");
            const d = res.data?.data ?? res.data ?? {};
            const status = String(d.status || d.state || "unknown").toUpperCase();
            const mediaUrl = findFirstUrl(d, [/\.(mp4|mov|webm)(\?|$)/i]);

            if (mediaUrl && /done|complete|success|ready/i.test(status)) {
                const sent = await sendFromMediaResult({
                    sock, jid, msg, reply, res, title: `${name} · AI VIDEO`, botName: name, defaultType: "video",
                });
                if (sent) return;
            }
            const rows = [
                `• *Job ID:* \`${jobId}\``,
                `• *Status:* ${status}`,
                d.progress != null ? `• *Progress:* ${d.progress}%` : "",
                mediaUrl ? `• *Video:* ${mediaUrl.url}` : "",
                d.message ? `• *Note:* ${d.message}` : "",
            ];
            const footer = !mediaUrl ? `Retry: ${prefix}aivstatus ${jobId}` : "";
            await reply(formatCard(`${name} · AI VIDEO STATUS`, rows, footer));
        } catch (err) {
            await reply(`❌ *aivstatus failed:* ${err.message}\n${FOOTER}`);
        }
    },
};

export default [chreact, wach, fancy, aio, instagram, aiimage, aivideo, aivstatus];
