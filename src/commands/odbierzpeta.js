const { SlashCommandBuilder, EmbedBuilder, AttachmentBuilder } = require('discord.js');
const { hasClaimedStarterPet, claimStarterPet } = require('../database');
const { renderDuckMascot } = require('../cardRenderer');
const { getEvolutionName } = require('../utils');

const STARTER_PET_NAME = 'Kaczka';
const STARTER_PET_EMOJI = '🦆';
// Pet zawsze startuje na etapie 1 - już nie ewoluuje automatycznie z poziomem, kolejne etapy
// kupuje się świadomie komendą /ulepszpeta (wymaga poziomu i zapłaty).
const STARTER_STAGE = 1;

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

    claimStarterPet(userId, interaction.user.tag, STARTER_PET_NAME, STARTER_PET_EMOJI, STARTER_STAGE);

    const attachment = new AttachmentBuilder(await renderDuckMascot(STARTER_STAGE), { name: 'kaczka.png' });

    const embed = new EmbedBuilder()
      .setColor(0x6c8cff)
      .setTitle(`${STARTER_PET_EMOJI} Nowy zwierzak!`)
      .setDescription(
        `Gratulacje! Do Twojego ekwipunku trafiła **${STARTER_PET_NAME}** (${getEvolutionName(STARTER_STAGE)}).\nSprawdź ją komendą \`/profil\`, a kolejne etapy ewolucji kup komendą \`/ulepszpeta\`.`,
      )
      .setThumbnail('attachment://kaczka.png')
      .setTimestamp();

    await interaction.reply({ embeds: [embed], files: [attachment], ephemeral: true });
  },
};
