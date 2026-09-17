const { Events } = require('discord.js');
const {
  startVoiceSession,
  setVoiceSessionMuted,
  endVoiceSession,
  startStreamSession,
  endStreamSession,
  startEarningSession,
  endEarningSession,
} = require('../voiceTracker');
const { getChannelConfig } = require('../database');

function earningAllowedOn(channel) {
  return Boolean(channel) && getChannelConfig(channel.id).earning_enabled !== 0;
}

module.exports = {
  name: Events.VoiceStateUpdate,
  execute(oldState, newState) {
    const userId = newState.id ?? oldState.id;
    if (!userId) return;

    const guild = newState.guild ?? oldState.guild;
    if (guild?.id !== process.env.GUILD_ID) return;

    // member może być null, jeśli discord.js jeszcze nie ma go w cache - nie przerywamy
    // wtedy śledzenia (inaczej sesja zostaje "zawieszona" i dolicza czas w nieskończoność),
    // tylko używamy surowego ID i awaryjnej nazwy.
    const member = newState.member ?? oldState.member;
    if (member?.user?.bot) return;

    const username = member?.user?.tag ?? userId;

    const oldChannel = oldState.channel;
    const newChannel = newState.channel;

    // Start/koniec streamowania (udostępniania ekranu).
    if (!oldState.streaming && newState.streaming) {
      startStreamSession(userId);
    } else if (oldState.streaming && !newState.streaming) {
      endStreamSession(userId, username);
    }

    // Opuszczenie kanału w trakcie streamowania też kończy sesję streamu.
    if (!newChannel && oldState.streaming) {
      endStreamSession(userId, username);
    }

    if (oldChannel?.id !== newChannel?.id) {
      // Dołączenie, opuszczenie lub zmiana kanału głosowego. Zawsze kończymy trwającą sesję
      // zarobkową razem ze zmianą kanału (nawet gdy oba kanały pozwalają zarabiać) - inaczej
      // przejście na kanał z innym mnożnikiem nie zostałoby uwzględnione w naliczonej kwocie.
      // WAŻNE: endEarningSession musi wykonać się PRZED endVoiceSession - rozliczenie zarobku
      // odczytuje channelId z wciąż aktywnej sesji głosowej, żeby użyć właściwego mnożnika
      // kanału. Odwrócona kolejność liczyła zarobek z mnożnikiem x1 zamiast kanału.
      endEarningSession(userId, username);
      endVoiceSession(userId, username);

      if (newChannel) {
        startVoiceSession(userId, newChannel.id, newChannel.name, newState.mute);
        if (!newState.mute && earningAllowedOn(newChannel)) {
          startEarningSession(userId);
        }
      }
      return;
    }

    // Ten sam kanał - tylko zmiana wyciszenia decyduje o starcie/końcu zarabiania.
    if (!newChannel) return;

    setVoiceSessionMuted(userId, newState.mute);

    if (oldState.mute && !newState.mute) {
      if (earningAllowedOn(newChannel)) startEarningSession(userId);
    } else if (!oldState.mute && newState.mute) {
      endEarningSession(userId, username);
    }
  },
};
