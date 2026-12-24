// Template plugin file (files starting with "_" are skipped automatically).
// Copy this file to plugins/myapi.js, customize the endpoint & env var, then run ".reload".

import { getApiConfig, callApi } from "../api-config.js";

export default {
    name: "myapi",
    aliases: ["myalias"],
    category: "CUSTOM", // DOWNLOAD | AI | CHANNEL | TOOLS | CUSTOM | ADMIN
    desc: "Example API command",
    async run({ query, reply, prefix, botName }) {
        if (!query) return reply(`Usage: ${prefix}myapi <text>`);

        // Reads URL + API key from config/apis.json and .env (never hardcode keys in JS!)
        const { baseUrl, apiKey, header } = getApiConfig("example");
        if (!baseUrl) return reply(`Set API first: ${prefix}setapi example https://api.example.com/v1 env:EXAMPLE_KEY`);

        const url = `${baseUrl}/search?q=${encodeURIComponent(query)}`;
        try {
            const res = await callApi(url, { apiKey, header });
            await reply(`*${botName} · RESULT*\n${JSON.stringify(res.data, null, 2).slice(0, 1500)}`);
        } catch (err) {
            await reply(`❌ myapi failed: ${err.message}`);
        }
    },
};
