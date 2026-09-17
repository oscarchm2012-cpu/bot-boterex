const { Events } = require('discord.js');
const { addMessage } = require('../database');

module.exports = {
  name: Events.MessageCreate,
  execute(message) {
    if (message.author.bot) return;
    if (!message.guild) return;
    if (message.guild.id !== process.env.GUILD_ID) return;
    addMessage(message.author.id, message.author.tag);
  },
};
