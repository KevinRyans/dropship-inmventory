# Bildekommisjon App (Vite + TypeScript)

Mobilvennlig, statisk webapp for å holde oversikt over bilder hentet på kommisjon, salg, fortjeneste og betalinger.

## Funksjoner

- PIN-las i nettleseren (lokal tilgangskontroll)
- Dashboard med store nøkkeltall:
  - Lager (totalt + per type)
  - Utestående til kamerat
  - Totalt solgt (belop + antall)
  - Total fortjeneste
  - Totalt betalt historisk
- Registrering av:
  - `Hentet` (inn på lager)
  - `Solgt` (ut av lager)
  - `Betaling` (med delbetaling per henting)
- Betalingsflyt med per-rad justering (`-` / `+`) og antallfelt `0..gjenstar`
- Betalingsvisning er gruppert per type (ikke per enkelt-henting), med automatisk fordeling i bakgrunnen
- Fast inventar vises alltid:
  - `Marlboro Gold`
  - `Marlboro Rød`
  - `Prince Rød`
  - Du kan fortsatt registrere nye typer ved behov
- Historikk med filtre (type, kategori, fra/til dato)
- Redigering/sletting av hendelser
- Import/eksport:
  - JSON backup av hele state
  - CSV eksport av hendelser og betalinger
- Lokal lagring i `localStorage` under en nøkkel

## Prosjektstruktur

```text
.
+- index.html
+- package.json
+- tsconfig.json
+- vite.config.ts
+- README.md
+- src
   +- main.ts        # App bootstrap
   +- app.ts         # UI, navigasjon, modaler, hendelser
   +- store.ts       # State-manager, beregninger, localStorage
   +- types.ts       # Datamodell og typer
   +- utils.ts       # Formatering, parsing, hjelpefunksjoner
   +- style.css      # Mobil-forst styling
```

## Kjør lokalt

```bash
npm install
npm run dev
```

## Bygg

```bash
npm run build
npm run preview
```

## Deploy til GitHub Pages

`vite.config.ts` leser `VITE_BASE_PATH`.

Eksempel for repo `my-repo`:

PowerShell:

```powershell
$env:VITE_BASE_PATH='/my-repo/'
npm run build
```

Bash:

```bash
VITE_BASE_PATH=/my-repo/ npm run build
```

Publiser innholdet i `dist/` til GitHub Pages.

## Datamodell

Appen lagrer hendelser i en felles liste:

- `pickup`
  - `category`
  - `quantity`
  - `costPerItem`
  - `paidQuantity` (hvor mange i denne hentingen som er markert betalt)
  - `paid` (true nar `paidQuantity >= quantity`)
- `sale`
  - `category`
  - `quantity`
  - `salePricePerItem`
  - `costPerItem`
- `payment`
  - `allocations[]`
  - hver allocation er `{ pickupId, quantity }`
  - dette gjor delbetaling mulig (f.eks. 2 av 5 i samme henting)

Nøkkeltall beregnes dynamisk fra hendelsene.

## Lagringsnøkkel

- `localStorage` key: `thorw.bildekommisjon.v1`

