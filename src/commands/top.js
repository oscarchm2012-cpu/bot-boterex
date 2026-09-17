const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require('discord.js');
const { getTopUsers, countUsers } = require('../database');
const { getLiveVoiceSeconds, getLiveStreamSeconds } = require('../voiceTracker');
const { formatDuration } = require('../utils');

const PAGE_SIZE = 10;

const CATEGORIES = {
  wiadomosci: { label: 'Wiadomości', column: 'messages_count', emoji: '💬' },
  glos: { label: 'Czas na kanałach głosowych', column: 'voice_seconds', emoji: '🔊' },
  stream: { label: 'Czas streamowania', column: 'stream_seconds', emoji: '🎥' },
};

function formatValue(categoryKey, row) {
  if (categoryKey === 'wiadomosci') return `${row.messages_count}`;
  if (categoryKey === 'glos') {
    return formatDuration(row.voice_seconds + getLiveVoiceSeconds(row.user_id));
  }
  return formatDuration(row.stream_seconds + getLiveStreamSeconds(row.user_id));
}

function buildTopMessage(categoryKey, page) {
  const meta = CATEGORIES[categoryKey];
  if (!meta) throw new Error(`Nieznana kategoria rankingu: ${categoryKey}`);

  const total = countUsers();
  const maxPage = Math.max(0, Math.ceil(total / PAGE_SIZE) - 1);
  const currentPage = Math.min(Math.max(page, 0), maxPage);
  const rows = getTopUsers(meta.column, PAGE_SIZE, currentPage * PAGE_SIZE);

  const description = rows.length
    ? rows
        .map(
          (row, i) =>
            `**${currentPage * PAGE_SIZE + i + 1}.** <@${row.user_id}> — ${formatValue(categoryKey, row)}`,
        )
        .join('\n')
    : 'Brak danych do wyświetlenia.';

  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`${meta.emoji} Ranking – ${meta.label}`)
    .setDescription(description)
    .setFooter({ text: `Strona ${currentPage + 1}/${maxPage + 1} • ${total} osób` })
    .setTimestamp();

  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`top:${categoryKey}:${currentPage - 1}`)
      .setLabel('◀ Poprzednia')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(currentPage <= 0),
    new ButtonBuilder()
      .setCustomId(`top:${categoryKey}:${currentPage + 1}`)
      .setLabel('Następna ▶')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(currentPage >= maxPage),
  );

  return { embeds: [embed], components: [buttons] };
}

module.exports = {
  CATEGORIES,
  buildTopMessage,
  data: new SlashCommandBuilder()
    .setName('top')
    .setDescription('Pokazuje ranking użytkowników w wybranej kategorii')
    .addStringOption((option) =>
      option
        .setName('kategoria')
        .setDescription('Kategoria rankingu')
        .setRequired(true)
        .addChoices(
          { name: 'Wiadomości', value: 'wiadomosci' },
          { name: 'Czas na kanałach głosowych', value: 'glos' },
          { name: 'Czas streamowania', value: 'stream' },
        ),
    ),

  async execute(interaction) {
    const categoryKey = interaction.options.getString('kategoria', true);
    await interaction.reply(buildTopMessage(categoryKey, 0));
  },
};
