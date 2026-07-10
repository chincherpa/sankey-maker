# Sankey Maker

Eine Rust/Tauri-Desktop-App, die Geldflüsse aus einer CSV-, XLSX- oder
XLSM-Datei als Sankey-Diagramm visualisiert: links die Eingänge, in der Mitte
das Budget, rechts die Ausgänge — jeweils mit einer Kategorie als
Zwischenstufe.

![Icon](src-tauri/icons/128x128.png)

## Eingabeformat

Eine simple Tabelle mit Kopfzeile. Pflichtspalten sind **Beschreibung**,
**Kategorie** und **Betrag**; optional sind **Typ** (`Eingang`/`Ausgang`) und
**Datum**:

| Datum      | Beschreibung | Kategorie  | Betrag | Typ     |
|------------|--------------|------------|--------|---------|
| 2026-06-14 | Saftstand    | Sommerfest | 50,00  | Eingang |
| 2026-06-14 | Spende       | Sommerfest | 20,00  | Eingang |
| 2026-06-21 | Ebayverkauf  | Eigenes    | 10,00  | Eingang |
| 2026-07-05 | Bastelmaterial | Material | 45,90  | Ausgang |

- Fehlt die Typ-Spalte, gelten **negative Beträge als Ausgang**.
- Beträge dürfen deutsches (`1.234,56 €`) oder englisches Format haben.
- Spaltennamen werden flexibel erkannt (z. B. auch `Quelle`, `Name`,
  `Wert`, `Art`, `Buchungstag` …), Titelzeilen vor der Kopfzeile werden
  übersprungen.
- CSV: Trennzeichen (`;`, `,`, Tab) und Windows-1252-Kodierung werden
  automatisch erkannt.

Beispieldateien: [`beispiel-daten.csv`](beispiel-daten.csv) und
[`beispiel-daten.xlsx`](beispiel-daten.xlsx). In der App gibt es außerdem
einen Knopf **Beispieldaten**.

## Funktionen

- **Sankey-Diagramm** (ECharts, lokal gebündelt): Quelle → Kategorie →
  Budget → Kategorie → Ziel, mit Verlaufsfarben, Beträgen an jedem Knoten,
  Hover-Hervorhebung benachbarter Flüsse und Tooltip.
- **Tabelle** aller Buchungen darunter: sortierbar per Klick auf die
  Spaltenköpfe, mit Typ-Badges und Kategorie-Farbpunkten.
- **Filter** (Volltextsuche, Eingang/Ausgang, Kategorien-Mehrfachauswahl)
  wirken gleichzeitig auf Tabelle **und** Diagramm; Summenkacheln
  (Eingänge / Ausgänge / Saldo) rechnen live mit.
- Datei öffnen per Dialog oder **Drag & Drop**, helles und dunkles
  Farbschema folgen dem System.

## Entwicklung

Voraussetzungen: [Rust](https://rustup.rs) und die üblichen
[Tauri-v2-Systemabhängigkeiten](https://tauri.app/start/prerequisites/)
(unter Linux u. a. `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`). Ein
Node-Toolchain wird **nicht** benötigt — das Frontend sind statische Dateien
in [`src/`](src/).

```sh
# App im Entwicklungsmodus starten
cargo run -p sankey-maker

# Parser-Tests (CSV-/XLSX-Parsing, Betragsformate)
cargo test -p sankey-parser

# Installierbare Pakete bauen (benötigt tauri-cli)
cargo install tauri-cli --version "^2"
cargo tauri build
```

Nützliche Nebenwerkzeuge:

```sh
# Beispiel-XLSX neu erzeugen
cargo run -p sankey-parser --example gen_beispiel

# App-Icons neu erzeugen (reines Python, keine Abhängigkeiten)
cd src-tauri/icons && python3 gen_icons.py
```

## Aufbau

```
crates/parser/   Rust-Bibliothek: liest CSV/XLSX/XLSM → Buchungen (mit Tests)
src-tauri/       Tauri-App: Fenster, Dateidialog, parse_file-Command
src/             Frontend: HTML/CSS/JS + gebündeltes ECharts
```
