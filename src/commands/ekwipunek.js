const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { getInventory, getUserStats } = require('../database');
const { formatMoney } = require('../utils');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ekwipunek')
    .setDescription('Pokazuje Twój ekwipunek'),

  async execute(interaction) {
    const userId = interaction.user.id;
    const items = getInventory(userId);
    const stats = getUserStats(userId);

    const embed = new EmbedBuilder()
      .setColor(0x6c8cff)
      .setAuthor({ name: interaction.user.tag, iconURL: interaction.user.displayAvatarURL() })
      .setTitle('🎒 Ekwipunek')
      .setDescription(
        items.length > 0
          ? items.map((item) => `**${item.item_name}** ×${item.quantity}`).join('\n')
          : 'Ekwipunek jest pusty. Kup coś w `/sklep` komendą `/kup`!',
      )
      .setFooter({ text: `Saldo: ${formatMoney(stats?.money ?? 0)}` })
      .setTimestamp();

    await interaction.reply({ embeds: [embed], ephemeral: true });
  },
};
