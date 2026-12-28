mod cloud;
mod store;

use serde::{Deserialize, Serialize};
use sheet::Sheet;
use std::path::PathBuf;
use std::sync::Mutex;
use store::{Form, Store};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

/// File .qll người dùng mở từ Finder, chờ giao diện đến lấy.
#[derive(Default)]
struct Opened(Mutex<Vec<PathBuf>>);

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

fn built_in(form: Form) -> &'static [u8] {
    match form {
        Form::Logbook => include_bytes!("../templates/so-dau-bai.xlsx"),
        Form::Statement => include_bytes!("../templates/phieu-ke.xlsx"),
    }
}

#[derive(Serialize)]
struct Template {
    custom: bool,
    sheets: Vec<Sheet>,
}

/// Mẫu đang dùng: của người dùng tải lên, hoặc mẫu có sẵn.
#[tauri::command]
fn load_template(store: State<Store>, form: Form) -> Result<Template, String> {
    let own = store.template(form)?;
    Ok(Template {
        custom: own.is_some(),
        sheets: sheet::read_all(own.as_deref().unwrap_or(built_in(form)))?,
    })
}

#[tauri::command]
fn set_template(store: State<Store>, form: Form, bytes: Option<Vec<u8>>) -> Result<(), String> {
    store.set_template(form, bytes.as_deref())
}

#[tauri::command]
fn read_workbook(bytes: Vec<u8>) -> Result<Vec<Sheet>, String> {
    sheet::read_all(&bytes)
}

#[tauri::command]
fn load_profile(store: State<Store>) -> Result<String, String> {
    store.profile()
}

#[tauri::command]
fn save_profile(store: State<Store>, json: String) -> Result<(), String> {
    store.set_profile(&json)
}

#[derive(Deserialize)]
struct Filled {
    sheet: String,
    pages: Vec<sheet::Page>,
}

/// Điền vào mẫu đang dùng rồi hỏi chỗ lưu.
#[tauri::command]
async fn save_form(app: AppHandle, form: Form, name: String, sheets: Vec<Filled>) -> Result<Option<String>, String> {
    let own = app.state::<Store>().template(form)?;
    let mut data = own.unwrap_or_else(|| built_in(form).to_vec());
    for f in &sheets {
        data = sheet::fill(&data, &f.sheet, &f.pages)?;
    }
    let Some(p) = app.dialog().file().set_file_name(&name).blocking_save_file() else {
        return Ok(None);
    };
    let path = p.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, data).map_err(|e| format!("Không lưu được file: {e}"))?;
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

/// Giao diện chỉ đọc được đúng những file hệ điều hành đã giao cho ứng dụng.
#[tauri::command]
fn take_opened(opened: State<Opened>) -> Result<Vec<String>, String> {
    let paths = std::mem::take(&mut *opened.0.lock().map_err(|e| e.to_string())?);
    paths
        .iter()
        .map(|p| std::fs::read_to_string(p).map_err(|e| format!("Không mở được {}: {e}", p.display())))
        .collect()
}

pub fn run() {
    tauri::Builder::default()
        .manage(Opened::default())
        .manage(cloud::Cloud::default())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            app.manage(Store::new(app.path().app_data_dir()?));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_classes, save_class, delete_class, list_backups, read_sheet, save_sheets, save_text, reveal, take_opened,
            load_template, set_template, load_profile, save_profile, save_form, read_workbook,
            cloud::google_status, cloud::google_sign_in, cloud::google_pick, cloud::google_cancel, cloud::google_sign_out,
            cloud::drive_list, cloud::drive_info, cloud::drive_read, cloud::drive_create, cloud::drive_write,
            cloud::drive_people, cloud::drive_share, cloud::drive_unshare, cloud::load_links, cloud::save_link
        ])
        .build(tauri::generate_context!())
        .expect("không khởi động được ứng dụng")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                use tauri::Emitter;
                let paths = urls.iter().filter_map(|u| u.to_file_path().ok());
                if let Ok(mut list) = _app.state::<Opened>().0.lock() {
                    list.extend(paths);
                }
                let _ = _app.emit("opened-files", ());
            }
        });
}
