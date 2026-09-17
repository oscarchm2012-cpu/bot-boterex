const { Events, EmbedBuilder } = require('discord.js');

module.exports = {
  name: Events.GuildMemberAdd,
  async execute(member) {
    if (member.user.bot) return;
    if (member.guild.id !== process.env.GUILD_ID) return;

    const embed = new EmbedBuilder()
      .setColor(0x6c8cff)
      .setTitle(`Witaj na serwerze ${member.guild.name}! 👋`)
      .setDescription(
        `Cześć, **${member.user.username}**! Miło Cię tu widzieć.\n\n` +
          `🦆 Użyj komendy \`/odbierzpeta\`, aby jednorazowo odebrać swojego pierwszego zwierzaka do ekwipunku.\n` +
          `📊 Swój profil (pieniądze, poziom, czas na kanałach) sprawdzisz komendą \`/profil\`.`,
      )
      .setTimestamp();

    try {
      await member.send({ embeds: [embed] });
    } catch (error) {
      console.error(`Nie udało się wysłać wiadomości powitalnej do ${member.user.tag}:`, error);
    }
  },
};
