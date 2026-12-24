import { execFile } from "child_process";
import { promisify } from "util";
import { mkdtemp, readdir, readFile, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";

const run = promisify(execFile);
const API = (process.env.DL_API || "https://api.sayan-nexuswork.workers.dev").replace(/\/+$/, "");
const MAX = 90 * 1024 * 1024;
const MEDIA = /\.(mp4|mp3|m4a|jpe?g|png|webp)(\?|$)/i;
const SITES = /^https?:\/\/([\w-]+\.)*(youtube\.com|youtu\.be|instagram\.com|facebook\.com|fb\.watch|twitter\.com|x\.com|tiktok\.com|pinterest\.com|pin\.it|soundcloud\.com|reddit\.com|redd\.it)\//i;

let cachedYtdlpCmd = null;
let cachedHasFfmpeg = null;

async function getYtdlpCmd() {
    if (cachedYtdlpCmd) return cachedYtdlpCmd;
    for (const [cmd, prefixArgs] of [
        ["yt-dlp", []],
        ["python3", ["-m", "yt_dlp"]],
    ]) {
        try {
            await run(cmd, [...prefixArgs, "--version"], { timeout: 10000 });
            cachedYtdlpCmd = { cmd, prefixArgs };
            return cachedYtdlpCmd;
        } catch {}
    }
    return null;
}

async function hasFfmpeg() {
    if (cachedHasFfmpeg !== null) return cachedHasFfmpeg;
    try {
        await run("ffmpeg", ["-version"], { timeout: 8000 });
        cachedHasFfmpeg = true;
    } catch {
        cachedHasFfmpeg = false;
    }
    return cachedHasFfmpeg;
}

// API ka response format fixed nahi hai, isliye JSON me se media link dhoondte hain
function findMedia(data, wantAudio) {
    const found = [];
    (function walk(v, key) {
        if (typeof v === "string") {
            if (!/^https?:\/\//.test(v) || /thumb|cover|avatar|author|channel|api_?dev/i.test(key)) return;
            const audio = /audio|mp3|music/i.test(key) || /\.(mp3|m4a)(\?|$)/i.test(v);
            const image = /\.(jpe?g|png|webp)(\?|$)/i.test(v) || /image|photo/i.test(key);
            let score = MEDIA.test(v) ? 3 : 0;
            if (/download|video|audio|media|^url$|hd|play|link/i.test(key)) score += 2;
            if (wantAudio === audio) score += 4;
            if (score) found.push({ url: v, score, type: audio ? "audio" : image ? "image" : "video" });
        } else if (v && typeof v === "object") {
            for (const [k, x] of Object.entries(v)) walk(x, Array.isArray(v) ? key : k);
        }
    })(data, "");
    return found.sort((a, b) => b.score - a.score)[0] || null;
}

async function fromApi(endpoint, param, value, wantAudio = false) {
    const res = await fetch(`${API}/${endpoint}?${param}=${encodeURIComponent(value)}`, {
        signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`API HTTP ${res.status}`);
    const data = await res.json();
    const media = findMedia(data, wantAudio);
    if (!media) throw new Error("Media link nahi mila");
    const file = await fetch(media.url, { signal: AbortSignal.timeout(90000) });
    if (!file.ok) throw new Error(`Download HTTP ${file.status}`);
    if (Number(file.headers.get("content-length")) > MAX) throw new Error("File 90MB se badi hai");
    const buffer = Buffer.from(await file.arrayBuffer());
    const mime = file.headers.get("content-type") || "";
    if (/text|json|html/.test(mime)) throw new Error("Link media file nahi hai");
    const type = mime.startsWith("audio") ? "audio" : mime.startsWith("image") ? "image" : mime.startsWith("video") ? "video" : media.type;
    return { buffer, type, mime };
}

async function fromYtdlp(value, wantAudio) {
    const isLink = /^https?:\/\//i.test(value);
    if (isLink && !SITES.test(value)) throw new Error("Unsupported link");

    const ytdlp = await getYtdlpCmd();
    if (!ytdlp) throw new Error("yt-dlp installed nahi hai");

    const ffmpegOk = await hasFfmpeg();
    const dir = await mkdtemp(join(tmpdir(), "vfx-"));
    try {
        const format = wantAudio
            ? (ffmpegOk
                ? ["-f", "bestaudio[ext=m4a]/bestaudio/best", "-x", "--audio-format", "mp3", "--audio-quality", "0"]
                : ["-f", "bestaudio[ext=m4a]/bestaudio"])
            : (ffmpegOk
                ? ["-f", "b[ext=mp4][height<=720]/bv*[ext=mp4][height<=720]+ba[ext=m4a]/bv*[height<=720]+ba/b", "--merge-output-format", "mp4"]
                : ["-f", "b[ext=mp4][height<=720]/b[ext=mp4]/b"]);

        const target = isLink ? value : `ytsearch1:${value}`;
        const args = [
            ...ytdlp.prefixArgs,
            ...format,
            "--no-playlist",
            "--no-warnings",
            "--max-filesize", "90M",
            "-o", join(dir, "m.%(ext)s"),
            "--", target,
        ];
        await run(ytdlp.cmd, args, { timeout: 180000, maxBuffer: 8 * 1024 * 1024 });

        const files = (await readdir(dir)).filter((f) => !f.endsWith(".part") && !f.endsWith(".ytdl"));
        const file = files[0];
        if (!file) throw new Error("File nahi mili (90MB se badi ya unavailable)");

        const lower = file.toLowerCase();
        const isImg = /\.(jpe?g|png|webp)$/i.test(lower);
        const isAud = wantAudio || /\.(mp3|m4a|opus|ogg|webm|wav)$/i.test(lower) && !/\.mp4$/i.test(lower) && wantAudio;
        const type = isAud ? "audio" : isImg ? "image" : "video";
        const mime = isAud
            ? (lower.endsWith(".m4a") ? "audio/mp4" : lower.endsWith(".opus") || lower.endsWith(".ogg") ? "audio/ogg; codecs=opus" : "audio/mpeg")
            : isImg
                ? (lower.endsWith(".png") ? "image/png" : lower.endsWith(".webp") ? "image/webp" : "image/jpeg")
                : "video/mp4";

        return { buffer: await readFile(join(dir, file)), type, mime };
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
}

export async function resolveMedia(endpoint, param, value, wantAudio = false) {
    const isLink = /^https?:\/\//i.test(value);
    const preferYtdlp = endpoint !== "terabox" && (!isLink || SITES.test(value));

    if (preferYtdlp) {
        try {
            return await fromYtdlp(value, wantAudio);
        } catch (ytErr) {
            try {
                return await fromApi(endpoint, param, value, wantAudio);
            } catch (apiErr) {
                throw new Error(`yt-dlp: ${String(ytErr.message).split("\n")[0].slice(0, 120)} | API: ${apiErr.message}`);
            }
        }
    }

    try {
        return await fromApi(endpoint, param, value, wantAudio);
    } catch (apiErr) {
        try {
            return await fromYtdlp(value, wantAudio);
        } catch (ytErr) {
            throw new Error(`API: ${apiErr.message} | yt-dlp: ${String(ytErr.message).split("\n")[0].slice(0, 120)}`);
        }
    }
}

const make = (name, endpoint, { aliases = [], param = "url", audio = false, desc }) => ({
    name,
    aliases,
    desc,
    async run({ sock, jid, msg, query, reply, prefix, botName }) {
        if (!query) return reply(`Usage: ${prefix}${name} <${param === "url" ? "link" : "name"}>`);
        await reply("⏳ Download ho raha hai...");
        try {
            const m = await resolveMedia(endpoint, param, query, audio);
            const content = m.type === "audio"
                ? { audio: m.buffer, mimetype: m.mime?.startsWith("audio") ? m.mime : "audio/mpeg", ptt: false }
                : { [m.type]: m.buffer, caption: `📥 *${botName}*` };
            await sock.sendMessage(jid, content, { quoted: msg });
        } catch (err) {
            await reply(`❌ ${name} failed: ${err.message}`);
        }
    },
});

// Owner debug: API ka raw response dekhne ke liye
const apitest = {
    name: "apitest",
    desc: "API raw response",
    async run({ args, reply, isOwner }) {
        if (!isOwner) return;
        const [endpoint, ...rest] = args;
        if (!/^[a-z]+$/.test(endpoint || "") || !rest.length) return reply("Usage: .apitest alldown <link>");
        const param = /^https?:/.test(rest[0]) ? "url" : "q";
        const res = await fetch(`${API}/${endpoint}?${param}=${encodeURIComponent(rest.join(" "))}`, { signal: AbortSignal.timeout(15000) });
        await reply(`HTTP ${res.status}\n${(await res.text()).slice(0, 3000)}`);
    },
};

export default [
    apitest,
    make("alldown", "alldown", { aliases: ["dl", "ytdl"], desc: "Universal download" }),
    make("insta", "insta", { aliases: ["ig"], desc: "Instagram" }),
    make("facebook", "facebook", { aliases: ["fb"], desc: "Facebook" }),
    make("twitter", "twitter", { aliases: ["x"], desc: "Twitter / X" }),
    make("terabox", "terabox", { desc: "Terabox" }),
    make("pinterest", "pinterest", { aliases: ["pin"], desc: "Pinterest" }),
    make("play", "play", { aliases: ["song", "ytmp3"], param: "q", audio: true, desc: "Song by name" }),
    make("music", "music", { param: "q", audio: true, desc: "Music search" }),
    make("video", "video", { aliases: ["yt", "ytmp4"], param: "q", desc: "Video by name" }),
];
