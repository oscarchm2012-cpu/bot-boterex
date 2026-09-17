const { SlashCommandBuilder, EmbedBuilder, AttachmentBuilder } = require('discord.js');
const { renderShopCard } = require('../cardRenderer');
const { getDailyShopFruits } = require('../shop');
const { checkCooldown } = require('../cooldown');

const COOLDOWN_MS = 5000;

// Zawartość sklepu jest identyczna dla wszystkich przez cały dzień, więc kartę renderujemy
// tylko raz na dobę (przy zmianie losowania), zamiast za każdym wywołaniem komendy. Klucz musi
// obejmować WSZYSTKIE pola widoczne na karcie (nazwa/cena/czas/bonus), nie tylko klucze owoców -
// inaczej edycja owocu w panelu (bez zmiany dzisiejszego wyboru owoców) nie unieważniłaby
// cache'u i karta pokazywałaby stare dane, mimo że /kup i tak liczy zawsze od świeżych danych z bazy.
let cache = { key: null, buffer: null };

async function getShopCardBuffer(fruits) {
  const key = fruits.map((f) => `${f.key}:${f.name}:${f.price}:${f.durationMin}:${f.bonus}`).join(',');
  if (cache.key !== key) {
    cache = { key, buffer: await renderShopCard({ fruits }) };
  }
  return cache.buffer;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('sklep')
    .setDescription('Pokazuje dzisiejszy sklep z przedmiotami (odświeża się co 24h)'),

  async execute(interaction) {
    const cooldown = checkCooldown(`sklep:${interaction.user.id}`, COOLDOWN_MS);
    if (!cooldown.allowed) {
      await interaction.reply({
        content: `Zwolnij trochę! Spróbuj ponownie za ${Math.ceil(cooldown.remainingMs / 1000)}s.`,
        ephemeral: true,
      });
      return;
    }

    // Renderowanie karty może przekroczyć 3-sekundowe okno na wstępną odpowiedź Discorda.
    await interaction.deferReply();
    const fruits = getDailyShopFruits();
    const cardBuffer = await getShopCardBuffer(fruits);
    const attachment = new AttachmentBuilder(cardBuffer, { name: 'sklep-karta.png' });

    const embed = new EmbedBuilder()
      .setColor(0x6c8cff)
      .setImage('attachment://sklep-karta.png')
      .setFooter({ text: 'Sklep odświeża się codziennie o północy (UTC)' });

    await interaction.editReply({ embeds: [embed], files: [attachment] });
  },
};
