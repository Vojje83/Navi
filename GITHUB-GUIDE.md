# Steg för steg: från mappen till en app på telefon och dator

Ja – det är fortfarande GitHub som gäller. Du laddar upp mappen **en gång**, och GitHub bygger sedan åt dig:

- 📱 **Android:** GitHub publicerar appen som en webbadress som du installerar på telefonen från Chrome (en så kallad PWA – den får egen ikon och startar i helskärm som en vanlig app).
- 💻 **Windows:** GitHub bygger en installationsfil (`.exe`) som du laddar ner.

Du behöver inte installera något på datorn för detta (om du inte vill bygga lokalt) och du behöver inte kunna programmera. Räkna med 20–30 minuter första gången.

> **Viktigt att veta:** Appen behöver internet för kartor, rutter och sökning (du bad om att slippa offline-läge). Själva GPS-positionen behöver inget nät.

---

## Del 1 – Skapa konto och logga in

1. Gå till **https://github.com** och klicka **Sign up** (har du redan konto: **Sign in**).
2. Välj användarnamn, e-post och lösenord. Bekräfta e-postadressen via mejlet du får.
3. Du är nu inloggad. Ditt användarnamn används i adressen till appen senare, så välj något du är nöjd med.

## Del 2 – Skapa ett "repository" (projektet på GitHub)

1. Uppe till höger: klicka **+** → **New repository**.
2. **Repository name:** `navi`
3. Välj **Public**. (Varför: gratiskonton kan bara publicera webbappen från publika projekt. Koden innehåller inga hemligheter – det är bara appen och öppna kartkällor.)
4. Kryssa **inte** i "Add a README", ".gitignore" eller "license" – de finns redan i mappen.
5. Klicka **Create repository**. Lämna sidan öppen.

## Del 3 – Ladda upp filerna

Du har två vägar. **Alternativ A är enklast och säkrast.**

### Alternativ A – GitHub Desktop (rekommenderas)

1. Ladda ner och installera **GitHub Desktop**: https://desktop.github.com – logga in med ditt GitHub-konto.
2. Menyn **File → Add local repository…** och välj mappen `Navi`. Säger den att mappen inte är ett repository: klicka länken **create a repository** och bekräfta (Name: `navi`, lämna övrigt som det är, **Create repository**).
3. Till vänster ser du alla filer. Kontrollera att `node_modules`, `dist` och `.claude` **inte** finns med i listan (de ignoreras automatiskt av `.gitignore`).
4. Längst ned till vänster: skriv `Första versionen` i rutan **Summary** och klicka **Commit to main**.
   - Heter grenen `master` istället för `main`: välj **Branch → Rename branch…** och döp om till `main`.
5. Klicka **Publish repository** högst upp. **Avmarkera** "Keep this code private" (repot ska vara publikt) och klicka **Publish repository**.

### Alternativ B – Dra och släpp i webbläsaren

1. På repository-sidan: klicka **uploading an existing file**.
2. Öppna mappen `Navi` i Utforskaren och markera **allt utom** `node_modules`, `dist` och `.claude`. Dra in det i webbläsarfönstret.
   - ⚠️ Mappen `.github` (börjar med punkt) måste följa med – den innehåller byggrecepten. Är den dold i Utforskaren: **Visa → Visa → Dolda objekt**.
   - Webbläsaren tar max 100 filer åt gången. Ladda upp i omgångar om det behövs (t.ex. först `src`, sedan resten).
3. Skriv `Första versionen` under "Commit changes" och klicka **Commit changes**.

## Del 4 – Android: publicera och installera

### 4a. Slå på GitHub Pages (en gång)

1. På repository-sidan: **Settings** (kugghjulet i fliken längst upp) → **Pages** (i listan till vänster).
2. Under **Build and deployment → Source**: välj **GitHub Actions**.
3. Gå till fliken **Actions**. Du ser körningen **Publicera webbappen (Android/PWA)**. Väntar den på godkännande eller har inte startat: klicka på den och välj **Run workflow → Run workflow**.
4. Efter ca 1 minut blir symbolen grön ✅. Klicka på körningen → **deploy** → länken under *github-pages* är appens adress. Den ser ut så här:

   `https://DITTANVÄNDARNAMN.github.io/navi/`

   (Samma adress finns under **Settings → Pages**.)

### 4b. Installera på telefonen

1. Öppna adressen i **Chrome** på din Android-telefon. (Skicka den gärna till dig själv via mejl eller SMS.)
2. Tryck **⋮** (tre prickar uppe till höger) → **Installera app** (på vissa telefoner: **Lägg till på startskärmen** → **Installera**).
3. Appen **Navi** ligger nu bland dina appar och startar utan webbläsarens adressfält.
4. Första gången du trycker **Min GPS**: välj **Tillåt** när telefonen frågar om platsåtkomst (helst **Medan appen används** och **Exakt plats**).
5. Om GPS-chippet uppe till höger visar **"● GPS …"** och din fart räknas, fungerar det. Utomhus tar första positionen några sekunder.

Tips på Android:
- Låt skärmen vara på under körning – appen försöker hålla den tänd själv, men stäng av batterisparläge för Navi om skärmen släcks.
- Röstguidning använder telefonens svenska röst. Saknas den: **Inställningar → System → Språk → Text till tal** och installera svenska.
- Uppdateringar: när du ändrar något på GitHub publiceras det automatiskt. Starta om appen (stäng helt och öppna igen) för att få den nya versionen.

## Del 5 – Windows: bygga och installera

### 5a. Låt GitHub bygga installationsfilen

Du skapar en "release" – då startar bygget automatiskt:

1. På repository-sidan: klicka **Releases** (högra kolumnen) → **Create a new release**.
2. Klicka **Choose a tag**, skriv `v0.1.0` och välj **Create new tag: v0.1.0 on publish**.
3. Titel: `Navi 0.1.0`. Klicka **Publish release**.
4. Gå till fliken **Actions** → **Bygg Windows-app**. Bygget tar ca 5–10 minuter. Grön ✅ = klart.
5. Gå tillbaka till **Releases** → din release → under **Assets** hittar du:
   - `Navi-0.1.0-setup.exe` – **installationsprogram** (ger genväg i startmenyn och på skrivbordet)
   - `Navi-0.1.0-portable.exe` – kör direkt utan installation

   *(Bygget kan också startas utan release: **Actions → Bygg Windows-app → Run workflow**. Då hämtar du filen som "Artifact" längst ned på körningens sida.)*

### 5b. Installera

1. Ladda ner `.exe`-filen och dubbelklicka.
2. **Windows visar "Windows har skyddat datorn" (SmartScreen)?** Det beror på att filen inte är kodsignerad (signering kostar pengar per år). Klicka **Mer information → Kör ändå**. Filen är byggd av GitHub från din egen kod.
3. Följ installationsguiden (språk: svenska) och starta **Navi**.
4. **Platstjänster:** Windows måste tillåta appen att se platsen. **Inställningar → Integritet och säkerhet → Plats** → slå på **Platstjänster** och **Låt skrivbordsappar komma åt din plats**. Har datorn ingen GPS används wifi-/IP-position, som är mindre exakt – för riktig navigering på dator rekommenderas en **USB-GPS** (se nedan).
5. Vill du bara testa utan GPS: tryck **Simulering** och **▶ Starta demoresa**.

### USB-GPS (extern mottagare, valfritt)

1. Koppla in mottagaren. Den ska dyka upp som en COM-port i Windows (Enhetshanteraren → Portar).
2. I Navi: **Positionskälla → USB-GPS**, välj porten i listan.
3. Fungerar inget: öppna **Inställningar** och prova en annan **Hastighet (baud)** – de vanligaste är 9600 och 4800.

### Uppdatera Windows-appen senare

Skapa en ny release med nästa versionsnummer (`v0.1.1` …) – samma steg som ovan. Ändra också `"version"` i `package.json` så att filnamnet stämmer.

## Del 6 – Bygga själv på datorn (valfritt)

Kräver [Node.js 22](https://nodejs.org). Öppna PowerShell i mappen `Navi`:

```powershell
npm install
npm start       # kör skrivbordsappen
npm test        # tester
npm run dist    # bygger installationsfilerna i mappen dist\
```

## Felsökning

| Problem | Lösning |
|---|---|
| **Actions** visar ingenting | Fliken Actions → klicka "I understand my workflows, go ahead and enable them". Kör sedan **Run workflow**. |
| Pages-bygget misslyckas med "Pages not enabled" | Del 4a steg 2: Source ska vara **GitHub Actions**. Kör sedan om. |
| Adressen ger "404" | Vänta någon minut efter första publiceringen. Kontrollera att repot är **Public** och att adressen slutar med `/navi/`. |
| "Installera app" saknas i Chrome | Sidan måste vara öppnad via `https://…github.io/navi/`. Uppdatera sidan och vänta några sekunder. |
| Telefonen visar ingen position | Tillåt plats för Chrome/Navi (Inställningar → Appar → Navi → Behörigheter → Plats) och slå på telefonens platstjänst. Gå utomhus. |
| Bygget för Windows misslyckas | Öppna den röda körningen under Actions och klicka på det steg som är rött – felmeddelandet står där. Skicka det till mig så fixar vi det. |
| Kartan laddar men inga fartkameror syns | Kameradata hämtas från OpenStreetMaps Overpass-tjänst, som ibland är överbelastad. Prova igen om en stund (se README). |

## Att tänka på

- Använd inte appen aktivt medan du kör. Fartkameradatan från OpenStreetMap är **inte komplett** – håll alltid skyltad hastighet.
- Publika karttjänster är gratis men avsedda för måttlig användning. Blir appen populär behöver du egna servrar (se README).
- Vill du ha en riktig **APK** (installationsfil för Android som kan läggas i Play Butik) kan appen paketeras med Capacitor – det är ett separat nästa steg.
