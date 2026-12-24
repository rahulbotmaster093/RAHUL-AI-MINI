// Naya command: aisi file plugins/ me rakho aur bot restart karo
export default {
    name: "alive",
    aliases: ["bot"],
    category: "TOOLS",
    desc: "Bot status",
    run: ({ reply, botName }) => reply(`✨ ${botName} online hai`),
};
