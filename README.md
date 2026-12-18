# Navi – navigering med öppen kartdata

En navigeringsapp för Sverige byggd helt på öppen källkod och öppna data:

- **Kartor:** [OpenStreetMap](https://www.openstreetmap.org)-data via [OpenFreeMap](https://openfreemap.org) (vektorkartor, ingen API-nyckel), ritade med [MapLibre GL JS](https://maplibre.org)
- **Rutter & svenska körinstruktioner:** [Valhalla](https://github.com/valhalla/valhalla)
- **Adresssökning:** [Nominatim](https://nominatim.org)
- **Fartkameror & järnvägsövergångar:** OpenStreetMap via [Overpass API](https://overpass-api.de)
- **Position:** enhetens GPS/platstjänst (Geolocation API) – eller en inbyggd **simulator** för test

## Funktioner

| | |
|---|---|
| 🗺️ Karta | 3D-vy med följ-läge, dag/natt (automatiskt efter solens läge), zoom efter hastighet |
| 📍 Position | Visar var du är med GPS; fart och kurs räknas ut om enheten inte levererar dem |
| 🧭 Vägledning | Svängpil, avstånd, gatunamn, avfartsnummer, "sedan"-förhandsvisning, rondeller, ETA/tid/sträcka kvar |
| 🔊 Röst | Svensk röstguidning (om systemet har en svensk röst) samt ljudsignaler |
| 🚗 Hastighet | Digital hastighetsmätare + skyltad hastighetsgräns, varning (röd + ljud) vid överskridande |
| 📷 Fartkameror | Varning på avstånd (röst + signal) med kamerans gräns; sträckmätning, rödljuskameror, järnvägsövergångar (valfritt) |
| 🔁 Omräkning | Automatisk ny rutt om du kör fel, upp till 2 alternativa rutter, undvik motorväg/vägtull/färja |
| 🔎 Sök | Adresser och platser i Sverige, favoriter, senaste, snabbsök (bensin, laddning, parkering, mat) |
| 🧪 Simulator | Kör rutten virtuellt: tidsacceleration, fart över/under gräns, GPS-brus, testkameror, "kör fel väg" |

## Installera appen

| Enhet | Hur | Mer info |
|---|---|---|
| 📱 **Android** | Öppna appens webbadress (GitHub Pages) i Chrome → ⋮ → *Installera app* | [GITHUB-GUIDE.md](GITHUB-GUIDE.md), del 4 |
| 💻 **Windows** | Ladda ner `Navi-…-setup.exe` (eller `…-portable.exe`) från *Releases* | [GITHUB-GUIDE.md](GITHUB-GUIDE.md), del 5 |

Hela vägen från "jag har inget GitHub-konto" till färdig app står i **[GITHUB-GUIDE.md](GITHUB-GUIDE.md)**.

Positionskällor: **Simulering** (test), **Min GPS** (telefonens GPS, eller Windows platstjänst i skrivbordsappen) och **USB-GPS** (extern NMEA-mottagare via Web Serial, i skrivbordsappen och Chrome/Edge på dator).

Appen kräver internet för kartor, rutter och sökning (ingen offline-läge). GPS-positionen i sig behöver inget nät.

## Köra och testa lokalt

Du behöver [Node.js](https://nodejs.org) (22 eller nyare).

```bash
npm install        # första gången (hämtar Electron och byggverktyget)
npm start          # startar skrivbordsappen
npm run start:web  # eller: bara webbservern, öppna http://localhost:5173
npm test           # enhetstester (NMEA, geometri)
npm run dist       # bygger Windows-installationsfiler i mappen dist/
npm run make:icons # ritar om ikonerna (build/icon.svg är förlagan)
```

Webbversionen behöver inga paket alls: `node scripts/dev-server.mjs` räcker.

I webbläsaren: klicka **▶ Starta demoresa** i panelen "Testläge" så kör simulatorn Stockholm → Uppsala med röstguidning, hastighetsgränser och testkameror.

Tips för test:

- **Högerklicka** (eller håll nedtryckt på pekskärm) på kartan → *Åk hit* / *Starta härifrån*.
- Dra i **Fart relativt gräns** för att provoka överhastighetsvarningen.
- **↪ Kör fel väg** testar omräkning av rutten.
- Välj **Min GPS** för att använda enhetens riktiga position (webbläsaren frågar om tillstånd; kräver `localhost` eller https).

## Projektstruktur

```
src/
  index.html            gränssnittet
  css/app.css
  js/
    main.js             kopplar ihop allt (flöden, UI)
    mapview.js          MapLibre-karta, rutt/kameralager, kamerafölj, nattstil
    routing.js          Valhalla: rutter, hastighetsgränser, Route-klassen
    guidance.js         position → progress, nästa manöver, kvar-tid, avvikelse
    cameras.js          fartkameror via Overpass (cache + reservfil)
    simulator.js        virtuell bil med hastighetsprofil
    gps.js              positionskällor: webbläsar-GPS, Windows platstjänst, USB-GPS (Web Serial)
    nmea.js             tolkar NMEA-meddelanden från USB-GPS
    search.js           Nominatim + snabbsök
    voice.js            talsyntes + ljudsignaler
    geo.js, format.js, icons.js, storage.js, config.js, overpass.js
  manifest.webmanifest  gör appen installerbar på Android (PWA)
  sw.js                 service worker (appskalet; kartor/rutter cachas inte)
  icons/                appikoner
  vendor/maplibre-gl/   MapLibre GL JS (BSD-3-Clause), medföljer så appen fungerar utan bygge
electron/               skrivbordsappen (Windows): fönster, platstjänst, skärmlås
build/                  ikonförlaga (icon.svg) och ikon för installationsfilen
test/                   enhetstester (node --test)
scripts/
  dev-server.mjs        enkel statisk server
  update-cameras.mjs    skapar src/data/cameras-se.json som reservdata
  make-icons.mjs        ritar PNG-ikonerna
.github/workflows/
  pages.yml             publicerar webbappen (Android) på GitHub Pages
  build-windows.yml     bygger Windows-installationsfilen och lägger den under Releases
```

Själva appen (`src/`) är vanlig JavaScript (ES-moduler) utan byggsteg. Bygget behövs bara för Windows-installationsfilen.

## Data och användarvillkor – bra att veta

- **Publika tjänster har användningsgränser.** Valhalla (FOSSGIS), Nominatim och Overpass är gratis men avsedda för måttlig användning. För daglig/tung användning: kör egna instanser och byt adresserna i `src/js/config.js`.
- **Overpass är ibland överbelastat.** Kameradata hämtas därför i kartrutor, cachas i 7 dagar och flera speglar provas. Kör `npm run update:cameras` (sparsamt, t.ex. en gång i månaden) för att skapa `src/data/cameras-se.json` som appen faller tillbaka på.
- **Kameradatan kommer från OpenStreetMap och är inte komplett eller alltid aktuell.** Mobila kontroller och nytillkomna kameror saknas ofta. Förlita dig aldrig på appen för att undvika fartkontroller – håll skyltad hastighet.
- **Hastighetsgränser** hämtas från OSM (`maxspeed`). Saknas de visas "–".
- Ingen **realtidstrafik** (öppen trafikdata för hela Sverige kräver API-nyckel, t.ex. Trafikverket) – möjlig utbyggnad.
- Använd inte appen aktivt medan du kör. Låt passageraren sköta sökning och inställningar.

## Licens

Koden: MIT (se `LICENSE`). Kartdata © OpenStreetMap-bidragsgivare (ODbL). MapLibre GL JS: BSD-3-Clause.
