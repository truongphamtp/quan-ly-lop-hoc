mod store;

use serde::Deserialize;
use sheet::Sheet;
use std::path::PathBuf;
use store::Store;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

#[derive(Deserialize)]
struct OutFile {
    name: String,
    sheet: Sheet,
}

#[tauri::command]
fn load_classes(store: State<Store>) -> Result<Vec<String>, String> {
    store.load_all()
}

#[tauri::command]
fn save_class(store: State<Store>, id: String, json: String) -> Result<(), String> {
    store.save(&id, &json)
}

#[tauri::command]
fn delete_class(store: State<Store>, id: String) -> Result<(), String> {
    store.delete(&id)
}

#[tauri::command]
fn list_backups(store: State<Store>, id: String) -> Result<Vec<(u64, String)>, String> {
    store.backups(&id)
}

#[tauri::command]
fn read_sheet(bytes: Vec<u8>) -> Result<Sheet, String> {
    sheet::read(&bytes)
}

/// Hỏi thư mục rồi lưu các file .xlsx. Trả về None nếu người dùng bấm Huỷ.
#[tauri::command]
async fn save_sheets(app: AppHandle, files: Vec<OutFile>) -> Result<Option<Vec<String>>, String> {
    // Tạo đủ nội dung trước khi hỏi, để lỗi không để lại file dở dang.
    let built = files
        .iter()
        .map(|f| Ok((f.name.as_str(), sheet::write(&f.sheet)?)))
        .collect::<Result<Vec<_>, String>>()?;
    let Some(dir) = app.dialog().file().set_title("Chọn thư mục lưu").blocking_pick_folder() else {
        return Ok(None);
    };
    let dir = dir.into_path().map_err(|e| e.to_string())?;
    let mut paths = Vec::new();
    for (name, bytes) in built {
        let path = store::free_path(&dir, name);
        std::fs::write(&path, bytes).map_err(|e| format!("Không lưu được {name}: {e}"))?;
        paths.push(path.to_string_lossy().into_owned());
    }
    Ok(Some(paths))
}

#[tauri::command]
async fn save_text(app: AppHandle, name: String, text: String) -> Result<Option<String>, String> {
    let Some(p) = app.dialog().file().set_file_name(&name).blocking_save_file() else {
        return Ok(None);
    };
    let path = p.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, text).map_err(|e| format!("Không lưu được file: {e}"))?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Mở Finder và chọn sẵn file vừa lưu.
#[tauri::command]
fn reveal(path: String) -> Result<(), String> {
    let path = PathBuf::from(path);
    if !path.exists() {
        return Err("File không còn ở vị trí đã lưu.".into());
    }
    #[cfg(target_os = "macos")]
    std::process::Command::new("open")
        .arg("-R")
        .arg(&path)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            app.manage(Store::new(app.path().app_data_dir()?));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_classes, save_class, delete_class, list_backups, read_sheet, save_sheets, save_text, reveal
        ])
        .run(tauri::generate_context!())
        .expect("không khởi động được ứng dụng");
}
