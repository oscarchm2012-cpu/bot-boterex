const { Events, ChannelType } = require('discord.js');
const { syncChannel } = require('../database');

module.exports = {
  name: Events.ChannelUpdate,
  execute(oldChannel, newChannel) {
    if (newChannel.guild?.id !== process.env.GUILD_ID) return;
    if (newChannel.type !== ChannelType.GuildVoice) return;
    syncChannel(newChannel.id, newChannel.name);
  },
};
