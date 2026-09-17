require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Client, GatewayIntentBits, Collection, Events, ChannelType } = require('discord.js');
const {
  flushAll,
  flushOngoing,
  startVoiceSession,
  startStreamSession,
  startEarningSession,
  recordFruitBuff,
  scheduleFruitExpiryCheckpoint,
} = require('./voiceTracker');
const { syncChannel, getChannelConfig, getActiveFruitBuff } = require('./database');

const FLUSH_INTERVAL_MS = 10_000;

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildPresences,
  ],
});

client.commands = new Collection();
const commandsPath = path.join(__dirname, 'commands');
for (const file of fs.readdirSync(commandsPath).filter((f) => f.endsWith('.js'))) {
  const command = require(path.join(commandsPath, file));
  client.commands.set(command.data.name, command);
}

// Owija handler eventu tak, żeby żaden błąd z niego nigdy nie wyleciał dalej - ani odrzucona
// obietnica (async execute), ani zwykły synchroniczny throw (część handlerów, np.
// voiceStateUpdate, messageCreate, channelCreate/Update/Delete, ready, to zwykłe funkcje, nie
// async). Sam `Promise.resolve(event.execute(...)).catch(...)` łapie TYLKO odrzucenia - gdy
// execute rzuci synchronicznie, dzieje się to jeszcze przed wywołaniem Promise.resolve(), więc
// wyjątek leciałby dalej przez EventEmitter Discord.js (który go nie łapie) i musiałby dopiero
// zostać złapany awaryjnie przez globalny handler `uncaughtException` w Node - a po nim proces
// jest oficjalnie w niezdefiniowanym stanie i kontynuowanie działania nie jest zalecane.
function safeHandler(event) {
  return (...args) => {
    try {
      Promise.resolve(event.execute(...args, client)).catch((error) => {
        console.error(`Błąd w obsłudze eventu ${event.name}:`, error);
      });
    } catch (error) {
      console.error(`Błąd w obsłudze eventu ${event.name}:`, error);
    }
  };
}

const eventsPath = path.join(__dirname, 'events');
for (const file of fs.readdirSync(eventsPath).filter((f) => f.endsWith('.js'))) {
  const event = require(path.join(eventsPath, file));
  if (event.once) {
    client.once(event.name, safeHandler(event));
  } else {
    client.on(event.name, safeHandler(event));
  }
}

// Ostatnia linia obrony - loguje zamiast pozwolić Node ubić proces bota.
process.on('unhandledRejection', (reason) => {
  console.error('Nieobsłużone odrzucenie obietnicy:', reason);
});
process.on('uncaughtException', (error) => {
  console.error('Nieobsłużony wyjątek:', error);
});

client.once(Events.ClientReady, () => {
  // Tylko na docelowym serwerze - aktywność na innych serwerach (gdyby bot tam trafił) się nie liczy.
  const guild = client.guilds.cache.get(process.env.GUILD_ID);
  if (guild) {
    // Zczytaj wszystkie kanały głosowe serwera do bazy, żeby panel administratora mógł je skonfigurować.
    for (const channel of guild.channels.cache.values()) {
      if (channel.type === ChannelType.GuildVoice) {
        syncChannel(channel.id, channel.name);
      }
    }

    // Po (re)starcie pamięć śledzenia jest pusta - dogrywamy tych, którzy już są na VC,
    // żeby restart bota nie zerował im trwającej sesji (i nie duplikował jej przy kolejnym evencie).
    for (const voiceState of guild.voiceStates.cache.values()) {
      if (!voiceState.channel || voiceState.member?.user?.bot) continue;
      startVoiceSession(voiceState.id, voiceState.channel.id, voiceState.channel.name, voiceState.mute);
      const channelAllowsEarning = getChannelConfig(voiceState.channel.id).earning_enabled !== 0;
      if (!voiceState.mute && channelAllowsEarning) startEarningSession(voiceState.id);

      // Tak samo jak sesja głosowa/zarobkowa - trwający stream (udostępnianie ekranu) sprzed
      // restartu też trzeba dogrywać, inaczej czas streamu przestaje się naliczać do końca
      // streamu (nic po restarcie nie wie, że ta osoba streamuje, dopóki nie zacznie od nowa).
      if (voiceState.streaming) startStreamSession(voiceState.id);

      // Pamięć śledzenia bonusów z owoców (fruitBuffInfo) też jest pusta po restarcie - bez tego
      // rozliczenie kogoś z wciąż aktywnym buffem sprzed restartu nie wiedziałoby o nim nic aż do
      // wygaśnięcia w bazie, więc czas SPRZED wygaśnięcia zostałby rozliczony stawką podstawową.
      const activeFruit = getActiveFruitBuff(voiceState.id);
      if (activeFruit) {
        const username = voiceState.member?.user?.tag ?? voiceState.id;
        recordFruitBuff(voiceState.id, activeFruit.bonus, activeFruit.expiresAt);
        scheduleFruitExpiryCheckpoint(voiceState.id, username, activeFruit.expiresAt);
      }
    }
  }

  setInterval(() => {
    try {
      flushOngoing((userId) => client.users.cache.get(userId)?.tag ?? userId);
    } catch (error) {
      console.error('Błąd podczas okresowego flusha:', error);
    }
  }, FLUSH_INTERVAL_MS);
});

function shutdown() {
  console.log('Zamykanie bota, zapisywanie aktywnych sesji...');
  flushAll((userId) => client.users.cache.get(userId)?.tag ?? userId);
  client.destroy();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

client.login(process.env.DISCORD_TOKEN);
