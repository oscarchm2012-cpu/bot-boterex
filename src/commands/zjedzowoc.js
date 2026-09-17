const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { getInventory, eatFruit, getFruit, getActiveFruitBuff } = require('../database');
const { getFruits } = require('../shop');
const { formatDurationShort } = require('../utils');
const { checkpointEarning, recordFruitBuff, scheduleFruitExpiryCheckpoint } = require('../voiceTracker');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('zjedzowoc')
    .setDescription('Zjedz owoc ze swojego ekwipunku')
    .addStringOption((option) =>
      option
        .setName('owoc')
        .setDescription('Który owoc chcesz zjeść')
        .setRequired(true)
        .addChoices(...getFruits().map((fruit) => ({ name: fruit.name, value: fruit.key }))),
    ),

  async execute(interaction) {
    const fruitKey = interaction.options.getString('owoc', true);
    const fruit = getFruit(fruitKey);

    const userId = interaction.user.id;
    const owned = getInventory(userId).find((item) => item.item_key === fruitKey);

    if (!owned || owned.quantity <= 0) {
      await interaction.reply({
        content: `Nie masz w ekwipunku **${fruit.name}**. Sprawdź \`/ekwipunek\` albo kup w \`/sklep\` (\`/kup\`).`,
        ephemeral: true,
      });
      return;
    }

    const activeFruit = getActiveFruitBuff(userId);
    if (activeFruit) {
      const remainingMin = Math.max(1, Math.ceil((activeFruit.expiresAt - Date.now()) / 60_000));
      await interaction.reply({
        content: `Masz już aktywny owoc: **${activeFruit.name}** (jeszcze ${formatDurationShort(remainingMin * 60)}). Poczekaj, aż jego działanie się skończy, zanim zjesz kolejny.`,
        ephemeral: true,
      });
      return;
    }

    // Rozlicz dotychczasowy, jeszcze nieopłacony czas zarobkowy PRZED aktywacją nowego buffa -
    // inaczej nowy (wyższy) mnożnik zaliczyłby się wstecz do czasu sprzed zjedzenia owocu.
    checkpointEarning(userId, interaction.user.tag);

    const expiresAt = eatFruit(userId, fruitKey, fruit.name, fruit.bonus, fruit.durationMin, 1);
    if (!expiresAt) {
      await interaction.reply({
        content: 'Nie udało się zjeść owocu — spróbuj ponownie.',
        ephemeral: true,
      });
      return;
    }

    // Zapamiętaj bonus i dokładny moment wygaśnięcia NIEZALEŻNIE od bazy - dzięki temu każde
    // rozliczenie (timer, okresowy flush, koniec sesji) poprawnie rozdzieli okres na część przed
    // i po wygaśnięciu, nawet jeśli w bazie buff jest już wtedy nieaktywny.
    recordFruitBuff(userId, fruit.bonus, expiresAt);
    scheduleFruitExpiryCheckpoint(userId, interaction.user.tag, expiresAt);

    const embed = new EmbedBuilder()
      .setColor(0x6c8cff)
      .setTitle('😋 Zjedzone!')
      .setDescription(
        `Zjadłeś/aś **${fruit.name}**: +${fruit.bonus} do mnożnika zarobków przez ${formatDurationShort(fruit.durationMin * 60)}.\nSprawdź \`/profil\`, żeby zobaczyć efekt.`,
      )
      .setTimestamp();

    await interaction.reply({ embeds: [embed], ephemeral: true });
  },
};
