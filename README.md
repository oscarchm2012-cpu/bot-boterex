# bot-boterex

Bot Discord dla jednego serwera, który liczy aktywność i zamienia ją w prostą ekonomię:
- wiadomości, czas na kanałach głosowych, czas streamowania,
- zarobki (1$/min na VC, zależne od poziomu, wyciszenia i konfiguracji kanału),
- system poziomów i ewolucji "kaczki" (15 etapów, oparty o czas na VC),
- sklep z owocami (codziennie losowana oferta, konfigurowalna z wyprzedzeniem) dającymi czasowy bonus do zarobków,
- ekwipunek i zwierzaki.

Wszystkie dane trafiają do lokalnej bazy SQLite (`data/stats.db`, wbudowany moduł `node:sqlite` — bez
kompilacji natywnej), którą można edytować przez dołączony panel administratora.

## Konfiguracja

1. Zainstaluj zależności:
   ```
   npm install
   ```

2. Uzupełnij plik `.env` (na podstawie `.env.example`):
   - `DISCORD_TOKEN` – token bota z Discord Developer Portal (Bot → Reset Token / Token).
   - `CLIENT_ID` – ID aplikacji bota (Developer Portal → General Information → Application ID).
   - `GUILD_ID` – ID Twojego serwera (włącz tryb developera w Discordzie, PPM na serwer → Kopiuj ID).
   - `ADMIN_PORT` – port panelu administratora (opcjonalnie, domyślnie 3001).

3. W Discord Developer Portal → zakładka **Bot** → **Privileged Gateway Intents** włącz:
   - **SERVER MEMBERS INTENT**
   - **PRESENCE INTENT**
   (potrzebne do wykrywania gry/Spotify w `/info` oraz do wiadomości powitalnej).

4. Zaproś bota na serwer linkiem (podmień `CLIENT_ID`):
   ```
   https://discord.com/api/oauth2/authorize?client_id=CLIENT_ID&permissions=277025508416&scope=bot%20applications.commands
   ```

5. Zarejestruj komendy `/` na serwerze:
   ```
   npm run deploy
   ```

6. Uruchom bota:
   ```
   npm start
   ```

## Komendy

| Komenda | Opis |
| --- | --- |
| `/info [uzytkownik]` | Karta ze statystykami: wiadomości, czas na VC, czas streamu, aktualna gra, Spotify. |
| `/profil [uzytkownik]` | Karta profilu: pieniądze, poziom/XP, etap ewolucji kaczki, aktywny owoc, przycisk "Statystyki". |
| `/top kategoria` | Ranking serwera (wiadomości / czas na VC / czas streamu) z przewijaniem stron. |
| `/odbierzpeta` | Jednorazowy odbiór startowego zwierzaka (kaczki, etap 1) do ekwipunku. |
| `/ulepszpeta` | Kupuje kolejny etap ewolucji zwierzaka (wymaga poziomu i zapłaty — patrz niżej). |
| `/sklep` | Pokazuje dzisiejszą ofertę sklepu (4 losowe owoce, odświeżana co 24h). |
| `/kup pozycja` | Kupuje owoc z dzisiejszego sklepu za pieniądze. |
| `/ekwipunek` | Pokazuje wyłącznie własny ekwipunek i saldo. |
| `/zjedzowoc owoc` | Zjada owoc z ekwipunku — aktywuje czasowy bonus do mnożnika zarobków. |

## Jak liczą się zarobki

Na kanale głosowym (nie wyciszonym) nalicza się `1$ × mnożnik` za minutę, gdzie mnożnik to suma:
- **etapu ewolucji zwierzaka** (+0.5x co etap; etap NIE rośnie automatycznie z poziomem — trzeba go
  świadomie kupić komendą `/ulepszpeta`, patrz niżej),
- **aktywnego bonusu z owocu** (czasowy, po użyciu `/zjedzowoc`),

pomnożona przez **mnożnik kanału głosowego** ustawiony w panelu administratora (domyślnie ×1; kanał
może też mieć całkowicie wyłączone zarabianie).

## Ewolucja zwierzaka (`/ulepszpeta`)

`/odbierzpeta` daje zwierzaka na etapie 1 za darmo. Każdy kolejny etap wymaga jednocześnie
odpowiedniego **poziomu** (liczonego z czasu na VC) i **zapłaty** — jeśli któregoś z warunków
brakuje, komenda pokazuje dokładnie, czego dokładnie brakuje, i nic nie kupuje.

| Poziom | Etap | Cena |
| ---: | ---: | ---: |
| 1 | 1 | Darmowy |
| 11 | 2 | 1000 $ |
| 21 | 3 | 2000 $ |
| 31 | 4 | 3500 $ |
| 41 | 5 | 5500 $ |
| 51 | 6 | 8000 $ |
| 61 | 7 | 11000 $ |
| 71 | 8 | 14500 $ |
| 81 | 9 | 18500 $ |
| 91 | 10 | 23000 $ |
| 101 | 11 | 28000 $ |
| 111 | 12 | 33500 $ |
| 121 | 13 | 39500 $ |
| 131 | 14 | 46000 $ |
| 141 | 15 | 53000 $ |

## Panel administratora (lokalnie)

Webowy panel do podglądu i edycji wszystkich danych — działa na tej samej bazie SQLite co bot (może
być uruchomiony równocześnie z botem, dzięki trybowi WAL).

```
npm run admin
```

Dostępny pod `http://localhost:3001` (albo portem z `ADMIN_PORT`). Zakładki:
- **Użytkownicy** – lista z wyszukiwarką i sortowaniem (alfabetycznie / poziom / czas na VC / pieniądze),
  edycja statystyk, ekwipunku, zwierzaków (z listy 15 istniejących etapów ewolucji) i aktywnego buffa owocowego.
- **Sklep** – edytowalny katalog 12 owoców (cena, czas trwania, bonus) oraz planowanie oferty na
  najbliższe 7 dni z wyprzedzeniem.
- **Kanały** – lista kanałów głosowych zsynchronizowana z serwera Discord; włączanie/wyłączanie
  zarabiania i mnożnik per kanał.
- **Logi** – chronologiczny log zdarzeń (zakupy, zjedzone owoce, ewolucje zwierzaka, odbiór
  startowego peta, akcje z panelu: nadpisanie statystyk, czyszczenie buffa, zmiana konfiguracji
  kanału/owocu, edycje ekwipunku i zwierząt) ze stronicowaniem po 50. Nie obejmuje pojedynczych
  naliczeń zarobków z VC (te są zbyt częste, żeby log był czytelny).

**Bez żadnego uwierzytelniania** — narzędzie wyłącznie do użytku lokalnego. Nie wystawiaj go publicznie
bez dodania logowania.

## Uwaga bezpieczeństwa

Token bota w `.env` daje pełną kontrolę nad botem – nigdy nie commituj tego pliku (jest w `.gitignore`)
i nie udostępniaj go nikomu. Jeśli token kiedykolwiek trafił do rozmowy z AI, czatu, zrzutu ekranu albo
publicznego repo, zresetuj go w Discord Developer Portal (Bot → Reset Token).

## Struktura

```
src/
  index.js              – start bota, ładowanie komend/eventów, synchronizacja kanałów
  deploy-commands.js    – rejestracja komend / na serwerze
  database.js           – warstwa SQLite (node:sqlite) + migracje schematu
  voiceTracker.js       – śledzenie aktywnych sesji głosowych/streamu/zarobków w pamięci
  cardRenderer.js       – generowanie grafik (profil/info/sklep) przez @napi-rs/canvas
  shop.js               – logika dziennego losowania i katalogu sklepu
  utils.js              – formatery, wzory na XP/poziom/ewolucję/mnożniki
  cooldown.js           – prosty cooldown per-użytkownik dla kosztownych komend
  commands/             – handlery komend /
  events/               – obsługa eventów Discorda (wiadomości, VC, kanały, powitanie)
  admin/                – panel administratora (Express + EJS), osobny proces
assets/
  duck/                 – 15 obrazków etapów ewolucji kaczki
  fruit/                – 12 obrazków owoców
data/stats.db           – baza danych (tworzona automatycznie, w .gitignore)
```
