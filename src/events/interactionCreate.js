const { Events } = require('discord.js');
const { buildTopMessage } = require('../commands/top');
const { buildInfoMessage } = require('../commands/info');
const { checkCooldown } = require('../cooldown');

const INFO_COOLDOWN_MS = 5000;

async function replyWithError(interaction) {
  const payload = { content: 'Wystąpił błąd podczas wykonywania komendy.', ephemeral: true };
  try {
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp(payload);
    } else {
      await interaction.reply(payload);
    }
  } catch (error) {
    // Interakcja mogła wygasnąć albo Discord odrzucił odpowiedź - nie ma już nic do zrobienia,
    // ale to NIE może wylecieć dalej, bo inaczej ubiłoby to proces bota (unhandled rejection).
    console.error('Nie udało się wysłać komunikatu o błędzie:', error);
  }
}

async function handleChatInputCommand(interaction) {
  const command = interaction.client.commands.get(interaction.commandName);
  if (!command) return;

  try {
    await command.execute(interaction);
  } catch (error) {
    console.error(`Błąd podczas wykonywania komendy /${interaction.commandName}:`, error);
    await replyWithError(interaction);
  }
}

async function handleTopButton(interaction) {
  const [, categoryKey, pageStr] = interaction.customId.split(':');
  try {
    await interaction.update(buildTopMessage(categoryKey, Number.parseInt(pageStr, 10)));
  } catch (error) {
    console.error('Błąd podczas przewijania rankingu /top:', error);
  }
}

async function handleProfilStatsButton(interaction) {
  const [, userId] = interaction.customId.split(':');
  try {
    const cooldown = checkCooldown(`info:${interaction.user.id}`, INFO_COOLDOWN_MS);
    if (!cooldown.allowed) {
      await interaction.reply({
        content: `Zwolnij trochę! Spróbuj ponownie za ${Math.ceil(cooldown.remainingMs / 1000)}s.`,
        ephemeral: true,
      });
      return;
    }

    await interaction.deferReply();
    const target = await interaction.client.users.fetch(userId);
    await interaction.editReply(await buildInfoMessage(interaction, target));
  } catch (error) {
    console.error('Błąd podczas pokazywania statystyk z /profil:', error);
    await replyWithError(interaction);
  }
}

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    try {
      if (interaction.isChatInputCommand()) {
        await handleChatInputCommand(interaction);
        return;
      }

      if (interaction.isButton()) {
        if (interaction.customId.startsWith('top:')) {
          await handleTopButton(interaction);
        } else if (interaction.customId.startsWith('profil_stats:')) {
          await handleProfilStatsButton(interaction);
        }
      }
    } catch (error) {
      // Ostatnia linia obrony - żaden błąd z obsługi interakcji nie może wylecieć
      // poza handler eventu, bo Node potraktuje to jako unhandled rejection i ubije proces.
      console.error('Nieoczekiwany błąd podczas obsługi interakcji:', error);
    }
  },
};
