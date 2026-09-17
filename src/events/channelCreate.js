const { Events, ChannelType } = require('discord.js');
const { syncChannel } = require('../database');

module.exports = {
  name: Events.ChannelCreate,
  execute(channel) {
    if (channel.guild?.id !== process.env.GUILD_ID) return;
    if (channel.type !== ChannelType.GuildVoice) return;
    syncChannel(channel.id, channel.name);
  },
};
