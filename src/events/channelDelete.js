const { Events, ChannelType } = require('discord.js');
const { deleteChannelConfig } = require('../database');

module.exports = {
  name: Events.ChannelDelete,
  execute(channel) {
    if (channel.guild?.id !== process.env.GUILD_ID) return;
    if (channel.type !== ChannelType.GuildVoice) return;
    deleteChannelConfig(channel.id);
  },
};
