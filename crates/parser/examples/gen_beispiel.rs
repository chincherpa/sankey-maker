//! Erzeugt die Beispieldatei `beispiel-daten.xlsx` im Repo-Root.
//!
//! Aufruf: `cargo run -p sankey-parser --example gen_beispiel`

use rust_xlsxwriter::{Format, Workbook};

const ROWS: &[(&str, &str, &str, f64, &str)] = &[
    ("2026-06-14", "Saftstand", "Sommerfest", 50.0, "Eingang"),
    ("2026-06-14", "Spende", "Sommerfest", 20.0, "Eingang"),
    ("2026-06-14", "Kuchenverkauf", "Sommerfest", 84.5, "Eingang"),
    ("2026-06-21", "Ebayverkauf", "Eigenes", 10.0, "Eingang"),
    ("2026-06-28", "Flohmarkt", "Eigenes", 36.0, "Eingang"),
    ("2026-07-01", "Mitgliedsbeiträge", "Beiträge", 120.0, "Eingang"),
    ("2026-07-03", "Zuschuss Gemeinde", "Förderung", 200.0, "Eingang"),
    ("2026-07-05", "Bastelmaterial", "Material", 45.9, "Ausgang"),
    ("2026-07-05", "Farben & Pinsel", "Material", 22.4, "Ausgang"),
    ("2026-07-08", "Pizza Abschlussfeier", "Feste", 95.0, "Ausgang"),
    ("2026-07-08", "Getränke", "Feste", 38.5, "Ausgang"),
    ("2026-07-10", "Ausflug Bustickets", "Ausflug", 140.0, "Ausgang"),
    ("2026-07-10", "Eintritt Museum", "Ausflug", 60.0, "Ausgang"),
    ("2026-07-12", "Druckerpapier", "Büro", 8.99, "Ausgang"),
];

fn main() {
    let mut workbook = Workbook::new();
    let sheet = workbook.add_worksheet();
    let bold = Format::new().set_bold();
    let money = Format::new().set_num_format("#,##0.00 €");

    for (col, name) in ["Datum", "Beschreibung", "Kategorie", "Betrag", "Typ"]
        .iter()
        .enumerate()
    {
        sheet.write_string_with_format(0, col as u16, *name, &bold).unwrap();
    }
    for (i, (datum, beschreibung, kategorie, betrag, typ)) in ROWS.iter().enumerate() {
        let r = (i + 1) as u32;
        sheet.write_string(r, 0, *datum).unwrap();
        sheet.write_string(r, 1, *beschreibung).unwrap();
        sheet.write_string(r, 2, *kategorie).unwrap();
        sheet.write_number_with_format(r, 3, *betrag, &money).unwrap();
        sheet.write_string(r, 4, *typ).unwrap();
    }
    sheet.set_column_width(0, 12).unwrap();
    sheet.set_column_width(1, 24).unwrap();
    sheet.set_column_width(2, 14).unwrap();
    sheet.set_column_width(3, 12).unwrap();
    sheet.set_column_width(4, 10).unwrap();

    workbook.save("beispiel-daten.xlsx").unwrap();
    println!("beispiel-daten.xlsx geschrieben");
}
