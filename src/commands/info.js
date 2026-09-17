const { SlashCommandBuilder, EmbedBuilder, ActivityType, AttachmentBuilder } = require('discord.js');
const { getUserStats } = require('../database');
const { getLiveVoiceSeconds, getLiveStreamSeconds } = require('../voiceTracker');
const { formatDurationShort } = require('../utils');
const { renderInfoCard } = require('../cardRenderer');
const { checkCooldown } = require('../cooldown');

const COOLDOWN_MS = 5000;

async function buildInfoMessage(interaction, target) {
  const stats = getUserStats(target.id);

  const voiceSeconds = (stats?.voice_seconds ?? 0) + getLiveVoiceSeconds(target.id);
  const streamSeconds = (stats?.stream_seconds ?? 0) + getLiveStreamSeconds(target.id);

  const member = interaction.guild
    ? await interaction.guild.members.fetch(target.id).catch(() => null)
    : null;
  const activities = member?.presence?.activities ?? [];

  const gameActivity = activities.find((a) => a.type === ActivityType.Playing);
  const gameText = gameActivity ? gameActivity.name : 'Aktualnie nie gra w nic';

  const spotifyActivity = activities.find(
    (a) => a.type === ActivityType.Listening && a.name === 'Spotify',
  );
  const spotifyText = spotifyActivity
    ? `${spotifyActivity.details ?? 'Nieznany utwór'} — ${spotifyActivity.state ?? 'Nieznany wykonawca'}`
    : 'Nie słucha muzyki';

  const cardBuffer = await renderInfoCard({
    avatarURL: target.displayAvatarURL({ extension: 'png', size: 256 }),
    username: target.username,
    messages: `${stats?.messages_count ?? 0}`,
    voiceDuration: formatDurationShort(voiceSeconds),
    streamDuration: formatDurationShort(streamSeconds),
    game: gameText,
    spotify: spotifyText,
  });
  const attachment = new AttachmentBuilder(cardBuffer, { name: 'info-karta.png' });

  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setImage('attachment://info-karta.png')
    .setFooter({ text: stats ? `Ostatnia aktywność: ${stats.last_seen} UTC` : 'Brak zapisanych danych' });

  return { embeds: [embed], files: [attachment] };
}

module.exports = {
  buildInfoMessage,
  data: new SlashCommandBuilder()
    .setName('info')
    .setDescription('Pokazuje statystyki aktywności na serwerze')
    .addUserOption((option) =>
      option
        .setName('uzytkownik')
        .setDescription('Użytkownik, którego statystyki chcesz zobaczyć (domyślnie Ty)')
        .setRequired(false),
    ),

  async execute(interaction) {
    const cooldown = checkCooldown(`info:${interaction.user.id}`, COOLDOWN_MS);
    if (!cooldown.allowed) {
      await interaction.reply({
        content: `Zwolnij trochę! Spróbuj ponownie za ${Math.ceil(cooldown.remainingMs / 1000)}s.`,
        ephemeral: true,
      });
      return;
    }

    // Renderowanie karty może przekroczyć 3-sekundowe okno na wstępną odpowiedź Discorda.
    await interaction.deferReply();
    const target = interaction.options.getUser('uzytkownik') ?? interaction.user;
    await interaction.editReply(await buildInfoMessage(interaction, target));
  },
};
