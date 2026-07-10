use std::path::PathBuf;

use sankey_parser::ParseResult;

/// Liest eine CSV/XLSX/XLSM-Datei und liefert die Einträge als JSON.
/// Fehler kommen als deutschsprachige Meldung zurück und werden im
/// Frontend direkt angezeigt.
#[tauri::command]
fn parse_file(path: String) -> Result<ParseResult, String> {
    sankey_parser::parse_file(&PathBuf::from(path)).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![parse_file])
        .run(tauri::generate_context!())
        .expect("Fehler beim Starten der Tauri-Anwendung");
}
