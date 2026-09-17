const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { getUserStats, buyShopItem } = require('../database');
const { getShopSlotFruit, SHOP_SLOTS } = require('../shop');
const { formatMoney } = require('../utils');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('kup')
    .setDescription('Kup przedmiot z dzisiejszego sklepu')
    .addStringOption((option) =>
      option
        .setName('pozycja')
        .setDescription('Który przedmiot ze sklepu chcesz kupić')
        .setRequired(true)
        .addChoices(...SHOP_SLOTS.map((slot) => ({ name: slot.label, value: slot.value }))),
    ),

  async execute(interaction) {
    const slotValue = interaction.options.getString('pozycja', true);
    const fruit = getShopSlotFruit(slotValue);

    if (!fruit) {
      await interaction.reply({
        content: 'Nie udało się znaleźć tego przedmiotu w dzisiejszym sklepie.',
        ephemeral: true,
      });
      return;
    }

    const userId = interaction.user.id;
    const stats = getUserStats(userId);
    const money = stats?.money ?? 0;

    if (money < fruit.price) {
      await interaction.reply({
        content: `Nie stać Cię na **${fruit.name}** (${formatMoney(fruit.price)}). Masz tylko ${formatMoney(money)}.`,
        ephemeral: true,
      });
      return;
    }

    const success = buyShopItem(userId, interaction.user.tag, fruit.key, fruit.name, fruit.price);
    if (!success) {
      await interaction.reply({
        content: 'Zakup się nie powiódł — spróbuj ponownie.',
        ephemeral: true,
      });
      return;
    }

    const embed = new EmbedBuilder()
      .setColor(0x6c8cff)
      .setTitle('🛒 Zakup udany!')
      .setDescription(
        `Kupiłeś/aś **${fruit.name}** za ${formatMoney(fruit.price)}.\nSprawdź ekwipunek komendą \`/ekwipunek\`.`,
      )
      .setTimestamp();

    await interaction.reply({ embeds: [embed], ephemeral: true });
  },
};
