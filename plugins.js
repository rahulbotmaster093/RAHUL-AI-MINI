import fs from "fs";
import { loadCustomCommands, callApi } from "./api-config.js";

export const plugins = new Map();
export const commandList = [];
export const pluginCategories = {};

let reloadCounter = 0;

function registerPlugin(p) {
    if (!p?.name || typeof p.run !== "function") return;
    const name = p.name.toLowerCase();
    const category = String(p.category || (p.name === "apitest" ? "ADMIN" : "DOWNLOAD")).toUpperCase();
    commandList.push(name);
    if (!pluginCategories[category]) pluginCategories[category] = [];
    if (!pluginCategories[category].includes(name)) pluginCategories[category].push(name);
    for (const alias of [name, ...(p.aliases || [])]) {
        plugins.set(String(alias).toLowerCase(), { ...p, name, category });
    }
}

function buildCustomPlugin(entry) {
    return {
        name: entry.name,
        aliases: entry.aliases || [],
        category: entry.category || "CUSTOM",
        desc: entry.desc || "Custom API command",
        async run({ sock, jid, msg, query, reply, prefix, botName }) {
            const rawUrl = String(entry.url || "");
            if (rawUrl.includes("{query}") && !query) {
                return reply(`Usage: ${prefix}${entry.name} <query>`);
            }
            const url = rawUrl.replaceAll("{query}", encodeURIComponent(query || ""));
            const apiKey = (entry.apiKeyEnv && process.env[entry.apiKeyEnv]) || entry.apiKey || "";
            try {
                const res = await callApi(url, {
                    apiKey,
                    header: entry.header || "x-api-key",
                    method: entry.method || "GET",
                });
                if (res.kind === "media") {
                    const type = res.contentType.startsWith("image/") ? "image"
                        : res.contentType.startsWith("audio/") ? "audio" : "video";
                    await sock.sendMessage(jid, type === "audio"
                        ? { audio: res.buffer, mimetype: res.contentType }
                        : { [type]: res.buffer, caption: `*${botName} · ${entry.name.toUpperCase()}*` },
                    { quoted: msg });
                    return;
                }
                const out = typeof res.data === "string"
                    ? res.data
                    : JSON.stringify(res.data?.data ?? res.data, null, 2);
                await reply(`*${botName} · ${entry.name.toUpperCase()}*\n────────────────\n${out.slice(0, 1800)}`);
            } catch (err) {
                await reply(`❌ *${entry.name} failed:* ${err.message}`);
            }
        },
    };
}

// plugins/ folder ki har .js file (except _template*) automatically load hoti hai
export async function loadPlugins() {
    plugins.clear();
    commandList.length = 0;
    for (const k of Object.keys(pluginCategories)) delete pluginCategories[k];

    const bust = reloadCounter++ > 0 ? `?t=${Date.now()}` : "";
    const dir = new URL("./plugins/", import.meta.url);
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".js") && !f.startsWith("_")).sort();

    for (const file of files) {
        try {
            const mod = (await import(new URL(file, dir).href + bust)).default;
            for (const p of [mod].flat()) registerPlugin(p);
        } catch (err) {
            console.log(`[PLUGIN] ${file} load failed:`, err.message);
        }
    }

    // Dynamic JSON commands (added via .addcmd or config/custom-commands.json)
    for (const entry of loadCustomCommands()) {
        registerPlugin(buildCustomPlugin(entry));
    }

    console.log(`[PLUGIN] ${commandList.length} commands loaded (${Object.keys(pluginCategories).join(", ")})`);
    return commandList.length;
}

export const reloadPlugins = loadPlugins;
