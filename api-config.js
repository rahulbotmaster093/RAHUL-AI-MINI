import fs from "fs";
import path from "path";

const CONFIG_DIR = path.join(import.meta.dirname, "config");
export const APIS_FILE = path.join(CONFIG_DIR, "apis.json");
export const CUSTOM_CMDS_FILE = path.join(CONFIG_DIR, "custom-commands.json");

function ensureConfigDir() {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
}

function readJson(filePath, fallback) {
    try {
        if (fs.existsSync(filePath)) {
            return JSON.parse(fs.readFileSync(filePath, "utf8"));
        }
    } catch (err) {
        console.log(`[CONFIG] Failed to read ${path.basename(filePath)}:`, err.message);
    }
    return fallback;
}

function writeJson(filePath, data) {
    ensureConfigDir();
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

export function loadApis() {
    return readJson(APIS_FILE, {
        pakidev: {
            baseUrl: "https://api.pakidev.com/v1",
            apiKeyEnv: "PAKIDEV_API_KEY",
            header: "x-api-key",
            desc: "Pakidev multi-tool API",
        },
    });
}

export function saveApis(apis) {
    writeJson(APIS_FILE, apis);
}

export function getApiConfig(name) {
    const apis = loadApis();
    const entry = apis[String(name || "").toLowerCase()] || {};
    const baseUrl = String(
        (name === "pakidev" && process.env.PAKIDEV_API_URL) || entry.baseUrl || ""
    ).replace(/\/+$/, "");
    const header = entry.header || "x-api-key";
    const apiKey = String(
        (entry.apiKeyEnv && process.env[entry.apiKeyEnv]) ||
        entry.apiKey ||
        ""
    ).trim();
    return { name, baseUrl, header, apiKey, desc: entry.desc || "" };
}

export function setApiConfig(name, { baseUrl, apiKey, apiKeyEnv, header = "x-api-key", desc = "" }) {
    const key = String(name || "").toLowerCase().trim();
    const apis = loadApis();
    const prev = apis[key] || {};
    const next = {
        baseUrl: String(baseUrl || prev.baseUrl || "").replace(/\/+$/, ""),
        header: header || prev.header || "x-api-key",
        desc: desc || prev.desc || "",
    };
    if (apiKeyEnv) next.apiKeyEnv = apiKeyEnv;
    else if (prev.apiKeyEnv && !apiKey) next.apiKeyEnv = prev.apiKeyEnv;
    if (apiKey) next.apiKey = apiKey;
    else if (prev.apiKey && !apiKeyEnv) next.apiKey = prev.apiKey;
    apis[key] = next;
    saveApis(apis);
    return next;
}

export function maskSecret(secret = "") {
    const s = String(secret || "").trim();
    if (!s) return "(not set)";
    if (s.length <= 8) return "****";
    return `${s.slice(0, 5)}...${s.slice(-4)}`;
}

export function loadCustomCommands() {
    return readJson(CUSTOM_CMDS_FILE, []);
}

export function saveCustomCommands(list) {
    writeJson(CUSTOM_CMDS_FILE, list);
}

// Generic API caller helper for plugins & custom commands
export async function callApi(url, { apiKey = "", header = "x-api-key", method = "GET", timeoutMs = 45000 } = {}) {
    const headers = { Accept: "application/json, */*" };
    if (apiKey) {
        if (header.toLowerCase() === "authorization" && !/^bearer\s+/i.test(apiKey)) {
            headers[header] = `Bearer ${apiKey}`;
        } else {
            headers[header] = apiKey;
        }
    }
    const res = await fetch(url, {
        method,
        headers,
        signal: AbortSignal.timeout(timeoutMs),
    });
    const contentType = res.headers.get("content-type") || "";
    if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`HTTP ${res.status}${body ? ` — ${body.slice(0, 140)}` : ""}`);
    }
    if (contentType.startsWith("image/") || contentType.startsWith("video/") || contentType.startsWith("audio/")) {
        return { kind: "media", contentType, buffer: Buffer.from(await res.arrayBuffer()) };
    }
    const text = await res.text();
    try {
        return { kind: "json", data: JSON.parse(text), raw: text };
    } catch {
        return { kind: "text", data: text, raw: text };
    }
}
