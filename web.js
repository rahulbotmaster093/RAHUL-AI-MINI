import fs from "fs";
import http from "http";
import crypto from "crypto";

const hash = (s) => crypto.createHash("sha256").update(String(s)).digest();

async function readJsonBody(req, limit = 4096) {
    let raw = "";
    for await (const chunk of req) {
        raw += chunk;
        if (raw.length > limit) {
            const err = new Error("Request too large");
            err.statusCode = 413;
            throw err;
        }
    }
    try {
        return raw ? JSON.parse(raw) : {};
    } catch {
        const err = new Error("Invalid JSON");
        err.statusCode = 400;
        throw err;
    }
}

export function startWeb({ port, getSock, setTargetApp, requestPairingCodeFor, sendMessageTo, status }) {
    let fails = 0, resetAt = 0, lastPair = 0;
    const json = (res, code, body) => {
        res.writeHead(code, { "Content-Type": "application/json" });
        res.end(JSON.stringify(body));
    };
    const asset = (res, file, type) => {
        res.writeHead(200, { "Content-Type": type });
        res.end(fs.readFileSync(new URL(`./public/${file}`, import.meta.url)));
    };

    const checkAuth = (key, res) => {
        const secret = process.env.PAIR_KEY;
        if (!secret) {
            json(res, 403, { error: "Server par PAIR_KEY set karo (.env me)" });
            return false;
        }
        if (Date.now() > resetAt) {
            fails = 0;
            resetAt = Date.now() + 600000;
        }
        if (fails >= 5) {
            json(res, 429, { error: "10 minute baad try karo" });
            return false;
        }
        if (!crypto.timingSafeEqual(hash(key || ""), hash(secret))) {
            fails++;
            json(res, 401, { error: "Pair key galat hai" });
            return false;
        }
        return true;
    };

    const server = http.createServer(async (req, res) => {
        const reqPath = req.url.split("?")[0];
        if (reqPath === "/") return asset(res, "index.html", "text/html; charset=utf-8");
        if (reqPath === "/logo.jpg") return asset(res, "logo.jpg", "image/jpeg");
        if (reqPath === "/health" || reqPath === "/healthz") return json(res, 200, status());

        if (reqPath === "/api/pair" && req.method === "POST") {
            try {
                const { number, key, app } = await readJsonBody(req);
                if (!checkAuth(key, res)) return;

                const cleanApp = String(app || "whatsapp").toLowerCase() === "business" ? "business" : "whatsapp";
                setTargetApp?.(cleanApp);

                const digits = String(number || "").replace(/\D/g, "");
                if (digits.length < 8 || digits.length > 15) {
                    return json(res, 400, { error: "Country code ke saath number likho (e.g. 919356730236)" });
                }
                const sock = getSock();
                if (!sock) return json(res, 503, { error: "Bot start ho raha hai, thodi der baad try karo" });
                if (sock.authState.creds.registered) return json(res, 409, { error: "Bot pehle se linked hai" });
                if (Date.now() - lastPair < 15000) return json(res, 429, { error: "15 second ruko" });

                lastPair = Date.now();
                const code = requestPairingCodeFor
                    ? await requestPairingCodeFor(digits, cleanApp)
                    : await sock.requestPairingCode(digits);
                const formatted = code.match(/.{1,4}/g)?.join("-") || code;
                console.log(`[WEB] Pairing code generated for ${digits} (${cleanApp}): ${formatted}`);
                return json(res, 200, { code, formatted, app: cleanApp, number: digits });
            } catch (err) {
                console.log("[WEB] /api/pair error:", err?.message || err);
                return json(res, err?.statusCode || 500, { error: err?.message || "Code nahi bana, dobara try karo" });
            }
        }

        if (reqPath === "/api/send" && req.method === "POST") {
            try {
                const { number, message, key } = await readJsonBody(req);
                if (!checkAuth(key, res)) return;
                const text = String(message || "").trim();
                if (!text) return json(res, 400, { error: "Message likho" });
                const digits = String(number || "").replace(/\D/g, "");
                if (digits.length < 8 || digits.length > 15) {
                    return json(res, 400, { error: "Country code ke saath number likho" });
                }
                if (!sendMessageTo) return json(res, 501, { error: "Send API configured nahi hai" });
                const result = await sendMessageTo(digits, text);
                return json(res, 200, { ok: true, jid: result.jid });
            } catch (err) {
                console.log("[WEB] /api/send error:", err?.message || err);
                return json(res, err?.statusCode || 500, { error: err?.message || "Message send nahi hua" });
            }
        }

        return json(res, 404, { error: "Not found" });
    });
    server.on("error", (err) => console.log("[WEB] Error:", err.message));
    server.listen(port, "0.0.0.0", () => console.log(`[WEB] Listening on port ${port}`));
    return server;
}
