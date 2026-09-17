const { SlashCommandBuilder, EmbedBuilder, AttachmentBuilder } = require('discord.js');
const { hasClaimedStarterPet, claimStarterPet, getUserStats } = require('../database');
const { renderDuckMascot } = require('../cardRenderer');
const { computeXp, computeLevel, computeEvolutionStage, getEvolutionName } = require('../utils');

const STARTER_PET_NAME = 'Kaczka';
const STARTER_PET_EMOJI = '🦆';

module.exports = {
  data: new SlashCommandBuilder()
    .setName('odbierzpeta')
    .setDescription('Odbierz swojego pierwszego zwierzaka do ekwipunku (jednorazowo)'),

  async execute(interaction) {
    const userId = interaction.user.id;

    if (hasClaimedStarterPet(userId)) {
      await interaction.reply({
        content: 'Już odebrałeś/aś swojego startowego zwierzaka! Sprawdź go komendą `/profil`.',
        ephemeral: true,
      });
      return;
    }

    const stats = getUserStats(userId);
    const xp = computeXp(stats?.voice_seconds ?? 0);
    const { level } = computeLevel(xp);
    const evolutionStage = computeEvolutionStage(level);
    const evolutionName = getEvolutionName(evolutionStage);

    claimStarterPet(userId, interaction.user.tag, STARTER_PET_NAME, STARTER_PET_EMOJI, evolutionStage);

    const attachment = new AttachmentBuilder(await renderDuckMascot(evolutionStage), { name: 'kaczka.png' });

    const embed = new EmbedBuilder()
      .setColor(0x6c8cff)
      .setTitle(`${STARTER_PET_EMOJI} Nowy zwierzak!`)
      .setDescription(
        `Gratulacje! Do Twojego ekwipunku trafiła **${STARTER_PET_NAME}** (${evolutionName}).\nSprawdź ją komendą \`/profil\`.`,
      )
      .setThumbnail('attachment://kaczka.png')
      .setTimestamp();

    await interaction.reply({ embeds: [embed], files: [attachment], ephemeral: true });
  },
};
