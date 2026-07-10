//! Liest Geldfluss-Daten aus CSV-, XLSX- und XLSM-Dateien.
//!
//! Erwartetes Format: eine Kopfzeile mit mindestens den Spalten
//! Beschreibung, Kategorie und Betrag. Optional: Typ (Eingang/Ausgang)
//! und Datum. Fehlt die Typ-Spalte, entscheidet das Vorzeichen des
//! Betrags (negativ = Ausgang).

use std::path::Path;

use calamine::{open_workbook_auto, Data, Reader};
use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum EntryType {
    Eingang,
    Ausgang,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Entry {
    pub typ: EntryType,
    pub beschreibung: String,
    pub kategorie: String,
    /// Immer positiv; die Richtung steckt in `typ`.
    pub betrag: f64,
    pub datum: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ParseResult {
    pub entries: Vec<Entry>,
    /// Hinweise zu übersprungenen oder unvollständigen Zeilen.
    pub warnings: Vec<String>,
}

#[derive(Debug, Error)]
pub enum ParseError {
    #[error("Datei konnte nicht gelesen werden: {0}")]
    Io(#[from] std::io::Error),
    #[error("Excel-Datei konnte nicht gelesen werden: {0}")]
    Excel(#[from] calamine::Error),
    #[error("CSV-Datei konnte nicht gelesen werden: {0}")]
    Csv(#[from] csv::Error),
    #[error("Nicht unterstütztes Dateiformat: {0}. Unterstützt werden CSV, XLSX und XLSM.")]
    UnsupportedFormat(String),
    #[error("Keine Kopfzeile gefunden. Die Datei braucht eine Zeile mit den Spalten „Beschreibung“, „Kategorie“ und „Betrag“ (optional „Typ“ und „Datum“).")]
    NoHeader,
    #[error("Die Datei enthält keine auswertbaren Datenzeilen.")]
    NoData,
}

/// Zellwert, vereinheitlicht über CSV- und Excel-Quellen.
#[derive(Debug, Clone)]
enum Cell {
    Empty,
    Text(String),
    Number(f64),
}

impl Cell {
    fn is_empty(&self) -> bool {
        match self {
            Cell::Empty => true,
            Cell::Text(s) => s.trim().is_empty(),
            Cell::Number(_) => false,
        }
    }

    fn as_text(&self) -> String {
        match self {
            Cell::Empty => String::new(),
            Cell::Text(s) => s.trim().to_string(),
            Cell::Number(n) => format_number(*n),
        }
    }

    fn as_amount(&self) -> Option<f64> {
        match self {
            Cell::Empty => None,
            Cell::Number(n) => Some(*n),
            Cell::Text(s) => parse_amount(s),
        }
    }
}

/// Zahlen ohne unnötige Nachkommastellen als Text (für Datums-/Textspalten,
/// die in Excel als Zahl vorliegen).
fn format_number(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 1e15 {
        format!("{}", n as i64)
    } else {
        format!("{n}")
    }
}

pub fn parse_file(path: &Path) -> Result<ParseResult, ParseError> {
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "csv" | "txt" => parse_csv_bytes(&std::fs::read(path)?),
        "xlsx" | "xlsm" | "xls" | "ods" => parse_excel(path),
        other => Err(ParseError::UnsupportedFormat(other.to_string())),
    }
}

fn parse_excel(path: &Path) -> Result<ParseResult, ParseError> {
    let mut workbook = open_workbook_auto(path)?;
    let sheet_names = workbook.sheet_names().to_vec();
    let mut last_err = ParseError::NoData;
    // Erstes Blatt nehmen, das sich auswerten lässt.
    for name in sheet_names {
        let Ok(range) = workbook.worksheet_range(&name) else {
            continue;
        };
        let rows: Vec<Vec<Cell>> = range
            .rows()
            .map(|row| row.iter().map(cell_from_excel).collect())
            .collect();
        match rows_to_entries(rows) {
            Ok(result) => return Ok(result),
            Err(e) => last_err = e,
        }
    }
    Err(last_err)
}

fn cell_from_excel(data: &Data) -> Cell {
    match data {
        Data::Empty => Cell::Empty,
        Data::String(s) => Cell::Text(s.clone()),
        Data::Float(f) => Cell::Number(*f),
        Data::Int(i) => Cell::Number(*i as f64),
        Data::Bool(b) => Cell::Text(b.to_string()),
        Data::DateTime(dt) => match dt.as_datetime() {
            Some(d) => {
                use chrono::{Datelike, Timelike};
                let (date, time) = (d.date(), d.time());
                if time.hour() == 0 && time.minute() == 0 && time.second() == 0 {
                    Cell::Text(format!(
                        "{:04}-{:02}-{:02}",
                        date.year(),
                        date.month(),
                        date.day()
                    ))
                } else {
                    Cell::Text(format!(
                        "{:04}-{:02}-{:02} {:02}:{:02}",
                        date.year(),
                        date.month(),
                        date.day(),
                        time.hour(),
                        time.minute()
                    ))
                }
            }
            None => Cell::Number(dt.as_f64()),
        },
        Data::DateTimeIso(s) | Data::DurationIso(s) => Cell::Text(s.clone()),
        Data::Error(e) => Cell::Text(format!("{e:?}")),
    }
}

pub fn parse_csv_bytes(bytes: &[u8]) -> Result<ParseResult, ParseError> {
    let text = decode_text(bytes);
    let delimiter = detect_delimiter(&text);
    let mut reader = csv::ReaderBuilder::new()
        .delimiter(delimiter)
        .has_headers(false)
        .flexible(true)
        .from_reader(text.as_bytes());
    let mut rows = Vec::new();
    for record in reader.records() {
        let record = record?;
        rows.push(
            record
                .iter()
                .map(|field| {
                    let trimmed = field.trim();
                    if trimmed.is_empty() {
                        Cell::Empty
                    } else {
                        Cell::Text(trimmed.to_string())
                    }
                })
                .collect(),
        );
    }
    rows_to_entries(rows)
}

/// UTF-8 (mit/ohne BOM), sonst Windows-1252 (typisch für deutsche Excel-Exporte).
fn decode_text(bytes: &[u8]) -> String {
    let bytes = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes);
    match std::str::from_utf8(bytes) {
        Ok(s) => s.to_string(),
        Err(_) => {
            let (decoded, _, _) = encoding_rs::WINDOWS_1252.decode(bytes);
            decoded.into_owned()
        }
    }
}

fn detect_delimiter(text: &str) -> u8 {
    let first_line = text.lines().next().unwrap_or("");
    let candidates = [b';', b',', b'\t', b'|'];
    candidates
        .into_iter()
        .max_by_key(|&d| first_line.matches(d as char).count())
        .unwrap_or(b';')
}

#[derive(Debug, Default)]
struct ColumnMap {
    beschreibung: Option<usize>,
    kategorie: Option<usize>,
    betrag: Option<usize>,
    typ: Option<usize>,
    datum: Option<usize>,
}

fn match_header(cell: &str) -> Option<&'static str> {
    let name = cell.trim().to_lowercase();
    let name = name.as_str();
    const BETRAG: &[&str] = &["betrag", "amount", "wert", "summe", "value", "eur", "euro"];
    const KATEGORIE: &[&str] = &["kategorie", "category", "gruppe", "bereich", "zwischenstufe"];
    const BESCHREIBUNG: &[&str] = &[
        "beschreibung",
        "bezeichnung",
        "name",
        "quelle",
        "posten",
        "text",
        "verwendungszweck",
        "description",
        "label",
    ];
    const TYP: &[&str] = &["typ", "art", "type", "richtung"];
    const DATUM: &[&str] = &["datum", "date", "buchungstag"];
    if BETRAG.iter().any(|k| name.starts_with(k)) {
        Some("betrag")
    } else if KATEGORIE.iter().any(|k| name.starts_with(k)) {
        Some("kategorie")
    } else if BESCHREIBUNG.iter().any(|k| name.starts_with(k)) {
        Some("beschreibung")
    } else if TYP.iter().any(|k| name == *k) {
        Some("typ")
    } else if DATUM.iter().any(|k| name.starts_with(k)) {
        Some("datum")
    } else {
        None
    }
}

fn map_columns(row: &[Cell]) -> Option<ColumnMap> {
    let mut map = ColumnMap::default();
    for (i, cell) in row.iter().enumerate() {
        let Cell::Text(text) = cell else { continue };
        let slot = match match_header(text) {
            Some("betrag") => &mut map.betrag,
            Some("kategorie") => &mut map.kategorie,
            Some("beschreibung") => &mut map.beschreibung,
            Some("typ") => &mut map.typ,
            Some("datum") => &mut map.datum,
            _ => continue,
        };
        slot.get_or_insert(i);
    }
    // Eine Kopfzeile braucht mindestens Betrag und Beschreibung oder Kategorie.
    if map.betrag.is_some() && (map.beschreibung.is_some() || map.kategorie.is_some()) {
        Some(map)
    } else {
        None
    }
}

fn rows_to_entries(rows: Vec<Vec<Cell>>) -> Result<ParseResult, ParseError> {
    // Kopfzeile in den ersten Zeilen suchen (Titel-/Leerzeilen davor sind ok).
    let (header_idx, columns) = rows
        .iter()
        .take(10)
        .enumerate()
        .find_map(|(i, row)| map_columns(row).map(|m| (i, m)))
        .ok_or(ParseError::NoHeader)?;

    let mut entries = Vec::new();
    let mut warnings = Vec::new();
    for (offset, row) in rows[header_idx + 1..].iter().enumerate() {
        let line_no = header_idx + offset + 2; // 1-basiert, wie in Excel angezeigt
        if row.iter().all(Cell::is_empty) {
            continue;
        }
        let get = |idx: Option<usize>| idx.and_then(|i| row.get(i)).cloned().unwrap_or(Cell::Empty);

        let betrag_cell = get(columns.betrag);
        let Some(raw_betrag) = betrag_cell.as_amount() else {
            warnings.push(format!(
                "Zeile {line_no} übersprungen: Betrag „{}“ ist keine Zahl.",
                betrag_cell.as_text()
            ));
            continue;
        };
        if raw_betrag == 0.0 {
            warnings.push(format!("Zeile {line_no} übersprungen: Betrag ist 0."));
            continue;
        }

        let typ_text = get(columns.typ).as_text().to_lowercase();
        let typ = if !typ_text.is_empty() {
            if typ_text.starts_with("aus")
                || typ_text.starts_with("exp")
                || typ_text == "out"
                || typ_text == "-"
            {
                EntryType::Ausgang
            } else {
                EntryType::Eingang
            }
        } else if raw_betrag < 0.0 {
            EntryType::Ausgang
        } else {
            EntryType::Eingang
        };

        let beschreibung = {
            let text = get(columns.beschreibung).as_text();
            if text.is_empty() { "Unbenannt".to_string() } else { text }
        };
        let kategorie = {
            let text = get(columns.kategorie).as_text();
            if text.is_empty() { "Sonstiges".to_string() } else { text }
        };
        let datum = {
            let text = get(columns.datum).as_text();
            if text.is_empty() { None } else { Some(text) }
        };

        entries.push(Entry {
            typ,
            beschreibung,
            kategorie,
            betrag: raw_betrag.abs(),
            datum,
        });
    }

    if entries.is_empty() {
        return Err(ParseError::NoData);
    }
    Ok(ParseResult { entries, warnings })
}

/// Beträge aus Text, inkl. deutschem Zahlenformat und Währungszeichen:
/// „1.234,56 €“, „50,00“, „1,234.56“, „EUR 20“, „-10“.
pub fn parse_amount(raw: &str) -> Option<f64> {
    let mut s: String = raw
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect::<String>()
        .replace(['€', '$', '£'], "")
        .replace("EUR", "")
        .replace("eur", "");
    if s.is_empty() {
        return None;
    }
    // Buchhaltungsnotation: (50,00) bedeutet negativ.
    let mut negative = false;
    if s.starts_with('(') && s.ends_with(')') {
        negative = true;
        s = s[1..s.len() - 1].to_string();
    }
    if let Some(stripped) = s.strip_suffix('-') {
        negative = true;
        s = stripped.to_string();
    }

    let last_comma = s.rfind(',');
    let last_dot = s.rfind('.');
    let normalized = match (last_comma, last_dot) {
        // Beide vorhanden: das hintere Zeichen ist das Dezimaltrennzeichen.
        (Some(c), Some(d)) if c > d => s.replace('.', "").replace(',', "."),
        (Some(_), Some(_)) => s.replace(',', ""),
        // Nur Komma: Dezimaltrennzeichen, außer es sieht nach Tausendergruppe aus (1,234).
        (Some(c), None) => {
            let decimals = s.len() - c - 1;
            if decimals == 3 && s[..c].chars().any(|ch| ch.is_ascii_digit()) && s.matches(',').count() == 1 {
                // „1,234“ ist mehrdeutig; wir lesen es als 1234 (Tausendergruppe).
                s.replace(',', "")
            } else {
                s.replace(',', ".")
            }
        }
        // Nur Punkt: analog – „1.234“ als Tausendergruppe lesen.
        (None, Some(d)) => {
            let decimals = s.len() - d - 1;
            if decimals == 3 && s.matches('.').count() == 1 {
                s.replace('.', "")
            } else {
                s
            }
        }
        (None, None) => s,
    };

    normalized.parse::<f64>().ok().map(|v| if negative { -v } else { v })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_german_and_english_amounts() {
        assert_eq!(parse_amount("50"), Some(50.0));
        assert_eq!(parse_amount("50,00"), Some(50.0));
        assert_eq!(parse_amount("1.234,56"), Some(1234.56));
        assert_eq!(parse_amount("1,234.56"), Some(1234.56));
        assert_eq!(parse_amount("1.234"), Some(1234.0));
        assert_eq!(parse_amount("12,5"), Some(12.5));
        assert_eq!(parse_amount("50,00 €"), Some(50.0));
        assert_eq!(parse_amount("EUR 20"), Some(20.0));
        assert_eq!(parse_amount("-10"), Some(-10.0));
        assert_eq!(parse_amount("(50,00)"), Some(-50.0));
        assert_eq!(parse_amount("10-"), Some(-10.0));
        assert_eq!(parse_amount("abc"), None);
        assert_eq!(parse_amount(""), None);
    }

    #[test]
    fn parses_simple_csv_with_typ_column() {
        let csv = "Datum;Beschreibung;Kategorie;Betrag;Typ\n\
                   2026-06-14;Saftstand;Sommerfest;50,00;Eingang\n\
                   2026-06-14;Spende;Sommerfest;20,00;Eingang\n\
                   2026-06-20;Bastelmaterial;Material;15,50;Ausgang\n";
        let result = parse_csv_bytes(csv.as_bytes()).unwrap();
        assert_eq!(result.entries.len(), 3);
        assert_eq!(result.entries[0].beschreibung, "Saftstand");
        assert_eq!(result.entries[0].kategorie, "Sommerfest");
        assert_eq!(result.entries[0].betrag, 50.0);
        assert_eq!(result.entries[0].typ, EntryType::Eingang);
        assert_eq!(result.entries[2].typ, EntryType::Ausgang);
        assert!(result.warnings.is_empty());
    }

    #[test]
    fn infers_typ_from_sign_without_typ_column() {
        let csv = "Beschreibung,Kategorie,Betrag\n\
                   Ebayverkauf,Eigenes,10\n\
                   Druckerpapier,Büro,-4.99\n";
        let result = parse_csv_bytes(csv.as_bytes()).unwrap();
        assert_eq!(result.entries[0].typ, EntryType::Eingang);
        assert_eq!(result.entries[1].typ, EntryType::Ausgang);
        assert_eq!(result.entries[1].betrag, 4.99);
    }

    #[test]
    fn skips_leading_title_rows_and_bad_amounts() {
        let csv = "Kassenbericht 2026;;\n;;\nQuelle;Kategorie;Betrag\n\
                   Saftstand;Sommerfest;50\n\
                   Kaputt;Sommerfest;nix\n";
        let result = parse_csv_bytes(csv.as_bytes()).unwrap();
        assert_eq!(result.entries.len(), 1);
        assert_eq!(result.warnings.len(), 1);
        assert!(result.warnings[0].contains("Zeile 5"));
    }

    #[test]
    fn decodes_windows_1252() {
        let csv = b"Beschreibung;Kategorie;Betrag\nGeb\xfchren;B\xfcro;12,50\n";
        let result = parse_csv_bytes(csv).unwrap();
        assert_eq!(result.entries[0].beschreibung, "Gebühren");
        assert_eq!(result.entries[0].kategorie, "Büro");
    }

    #[test]
    fn missing_header_is_an_error() {
        let csv = "a;b;c\n1;2;3\n";
        assert!(matches!(
            parse_csv_bytes(csv.as_bytes()),
            Err(ParseError::NoHeader)
        ));
    }

    #[test]
    fn xlsx_roundtrip() {
        use rust_xlsxwriter::Workbook;
        let mut workbook = Workbook::new();
        let sheet = workbook.add_worksheet();
        for (col, name) in ["Datum", "Beschreibung", "Kategorie", "Betrag", "Typ"]
            .iter()
            .enumerate()
        {
            sheet.write_string(0, col as u16, *name).unwrap();
        }
        let rows: [(&str, &str, &str, f64, &str); 3] = [
            ("2026-06-14", "Saftstand", "Sommerfest", 50.0, "Eingang"),
            ("2026-06-14", "Spende", "Sommerfest", 20.0, "Eingang"),
            ("2026-07-01", "Bastelmaterial", "Material", 15.5, "Ausgang"),
        ];
        for (i, (datum, besch, kat, betrag, typ)) in rows.iter().enumerate() {
            let r = (i + 1) as u32;
            sheet.write_string(r, 0, *datum).unwrap();
            sheet.write_string(r, 1, *besch).unwrap();
            sheet.write_string(r, 2, *kat).unwrap();
            sheet.write_number(r, 3, *betrag).unwrap();
            sheet.write_string(r, 4, *typ).unwrap();
        }
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.xlsx");
        workbook.save(&path).unwrap();

        let result = parse_file(&path).unwrap();
        assert_eq!(result.entries.len(), 3);
        assert_eq!(result.entries[2].betrag, 15.5);
        assert_eq!(result.entries[2].typ, EntryType::Ausgang);
        assert_eq!(result.entries[0].datum.as_deref(), Some("2026-06-14"));
    }
}
