const { SlashCommandBuilder, EmbedBuilder, AttachmentBuilder } = require('discord.js');
const { getUserStats, hasClaimedStarterPet, getHighestPet, upgradePetStage } = require('../database');
const { renderDuckMascot } = require('../cardRenderer');
const {
  computeXp,
  computeLevel,
  formatMoney,
  getEvolutionName,
  MAX_EVOLUTION_STAGE,
  PET_UPGRADE_REQUIREMENTS,
} = require('../utils');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ulepszpeta')
    .setDescription('Ulepsz swojego zwierzaka do kolejnego etapu ewolucji (wymaga poziomu i zapłaty)'),

  async execute(interaction) {
    const userId = interaction.user.id;

    if (!hasClaimedStarterPet(userId)) {
      await interaction.reply({
        content: 'Nie masz jeszcze zwierzaka — odbierz go najpierw komendą `/odbierzpeta`.',
        ephemeral: true,
      });
      return;
    }

    const pet = getHighestPet(userId);
    if (!pet) {
      // Odebrany, ale bez wpisu w ekwipunku zwierząt (np. admin go usunął z panelu) - nie ma
      // co ewoluować.
      await interaction.reply({
        content: 'Nie masz obecnie żadnego zwierzaka do ulepszenia — skontaktuj się z administracją.',
        ephemeral: true,
      });
      return;
    }
    const currentStage = pet.stage;

    if (currentStage >= MAX_EVOLUTION_STAGE) {
      await interaction.reply({
        content: `Twój zwierzak jest już na maksymalnym etapie (**${getEvolutionName(MAX_EVOLUTION_STAGE)}**)!`,
        ephemeral: true,
      });
      return;
    }

    const targetStage = currentStage + 1;
    const targetName = getEvolutionName(targetStage);
    const requirement = PET_UPGRADE_REQUIREMENTS[targetStage];

    const stats = getUserStats(userId);
    const xp = computeXp(stats?.voice_seconds ?? 0);
    const { level } = computeLevel(xp);
    const money = stats?.money ?? 0;

    const unmet = [];
    if (level < requirement.level) {
      unmet.push(`poziom **${requirement.level}** (masz ${level})`);
    }
    if (money < requirement.price) {
      unmet.push(`**${formatMoney(requirement.price)}** (masz ${formatMoney(money)})`);
    }

    if (unmet.length > 0) {
      await interaction.reply({
        content: `Nie spełniasz wymagań ewolucji na **${targetName}**. Brakuje: ${unmet.join(' oraz ')}.`,
        ephemeral: true,
      });
      return;
    }

    const success = upgradePetStage(userId, pet.id, targetStage, targetName, requirement.price);
    if (!success) {
      // Pieniądze mogły zniknąć między sprawdzeniem a zapisem (np. zakup w sklepie w tej samej
      // chwili) - spendMoneyStmt i tak nie pozwoliłby zejść na minus, więc to bezpieczny odczyt.
      await interaction.reply({
        content: 'Nie udało się ulepszyć zwierzaka — sprawdź saldo i spróbuj ponownie.',
        ephemeral: true,
      });
      return;
    }

    const attachment = new AttachmentBuilder(await renderDuckMascot(targetStage), { name: 'kaczka.png' });

    const embed = new EmbedBuilder()
      .setColor(0x6c8cff)
      .setTitle('🦆 Ewolucja!')
      .setDescription(
        `Twój zwierzak ewoluował do **${targetName}** (etap ${targetStage}) za ${formatMoney(requirement.price)}!\nSprawdź go komendą \`/profil\`.`,
      )
      .setThumbnail('attachment://kaczka.png')
      .setTimestamp();

    await interaction.reply({ embeds: [embed], files: [attachment], ephemeral: true });
  },
};
