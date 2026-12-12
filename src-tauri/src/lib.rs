// All business logic lives in the frontend (SQLite via tauri-plugin-sql,
// Supabase sync via fetch). The Rust side only wires the plugins
// (including the updater, which downloads signed releases of the app itself).
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .run(tauri::generate_context!())
        .expect("error while running FleetLine");
}
