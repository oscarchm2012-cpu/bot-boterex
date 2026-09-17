const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
} = require('discord.js');
const { getUserStats, getLatestPet, getActiveFruitBuff, getHighestPetStage } = require('../database');
const { getLiveVoiceSeconds, getLiveMoney } = require('../voiceTracker');
const {
  formatDurationShort,
  formatMoney,
  computeXp,
  computeLevel,
  computeEvolutionStage,
  computeMoneyMultiplier,
  getEvolutionName,
} = require('../utils');
const { renderProfileCard } = require('../cardRenderer');
const { checkCooldown } = require('../cooldown');

const COOLDOWN_MS = 5000;

async function buildProfilMessage(target) {
  const stats = getUserStats(target.id);

  const voiceSeconds = (stats?.voice_seconds ?? 0) + getLiveVoiceSeconds(target.id);
  const money = (stats?.money ?? 0) + getLiveMoney(target.id);

  const xp = computeXp(voiceSeconds);
  const { level, xpIntoLevel, xpNeeded, progress } = computeLevel(xp);
  const levelStage = computeEvolutionStage(level);

  const latestPet = getLatestPet(target.id);
  // Etap = wyższy z: naturalnej ewolucji z poziomu i etapu ręcznie przyznanego (np. z panelu admina) -
  // levelowanie nigdy nie "cofa" tego, co dostałeś, ale wciąż może Cię wynieść wyżej.
  const grantedStage = getHighestPetStage(target.id);
  const evolutionStage = Math.max(levelStage, grantedStage);
  const petText = latestPet ? getEvolutionName(evolutionStage) : 'Brak';
  const multiplier = computeMoneyMultiplier(evolutionStage);

  const activeFruit = getActiveFruitBuff(target.id);
  const fruitRemainingMin = activeFruit
    ? Math.max(1, Math.ceil((activeFruit.expiresAt - Date.now()) / 60_000))
    : 0;

  const cardBuffer = await renderProfileCard({
    avatarURL: target.displayAvatarURL({ extension: 'png', size: 256 }),
    username: target.username,
    money: formatMoney(money),
    voiceDuration: formatDurationShort(voiceSeconds),
    level,
    xpIntoLevel,
    xpNeeded,
    progress,
    pet: petText,
    hasPet: Boolean(latestPet),
    petEvolutionStage: evolutionStage,
    petBonusText: `Mnożnik ×${multiplier.toFixed(1)}`,
    hasFruit: Boolean(activeFruit),
    fruitKey: activeFruit?.key,
    fruitName: activeFruit?.name,
    fruitBonusText: activeFruit ? `+${activeFruit.bonus}x • ${fruitRemainingMin} min` : undefined,
  });
  const attachment = new AttachmentBuilder(cardBuffer, { name: 'profil-karta.png' });

  const embed = new EmbedBuilder()
    .setColor(0x6c8cff)
    .setImage('attachment://profil-karta.png')
    .setFooter({ text: 'Kliknij „Statystyki”, aby zobaczyć pełne dane aktywności' });

  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`profil_stats:${target.id}`)
      .setLabel('Statystyki')
      .setStyle(ButtonStyle.Primary),
  );

  return { embeds: [embed], components: [buttons], files: [attachment] };
}

module.exports = {
  buildProfilMessage,
  data: new SlashCommandBuilder()
    .setName('profil')
    .setDescription('Pokazuje profil: zarobione pieniądze i czas na kanałach głosowych')
    .addUserOption((option) =>
      option
        .setName('uzytkownik')
        .setDescription('Użytkownik, którego profil chcesz zobaczyć (domyślnie Ty)')
        .setRequired(false),
    ),

  async execute(interaction) {
    const cooldown = checkCooldown(`profil:${interaction.user.id}`, COOLDOWN_MS);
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
    await interaction.editReply(await buildProfilMessage(target));
  },
};
