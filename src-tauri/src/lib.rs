mod cloud;
mod mydtu;
mod store;

use serde::{Deserialize, Serialize};
use sheet::Sheet;
use std::path::PathBuf;
use std::sync::Mutex;
use store::{Form, Store};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, FilePath};

/// File .qll người dùng mở từ Finder hoặc File Explorer, chờ giao diện đến lấy.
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

/// Nội dung file .xlsx, để gắn vào trang nhập điểm của MyDTU mà không phải lưu ra máy.
#[tauri::command]
fn sheet_bytes(sheet: Sheet) -> Result<Vec<u8>, String> {
    sheet::write(&sheet)
}

#[tauri::command]
fn word_html(bytes: Vec<u8>) -> Result<String, String> {
    sheet::word_html(&bytes)
}

/// Cất đề cương đang có trên MyDTU trước khi thay bằng bản mới.
#[tauri::command]
fn keep_syllabus(app: AppHandle, name: String, html: String) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("de-cuong-cu");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let name: String = name.chars().filter(|c| c.is_alphanumeric() || "-_ ".contains(*c)).collect();
    let path = store::free_path(&dir, &format!("{name}.html"));
    std::fs::write(&path, format!("<!DOCTYPE html><meta charset=\"utf-8\">{html}")).map_err(|e| format!("Không giữ được đề cương cũ: {e}"))?;
    Ok(path.to_string_lossy().into_owned())
}

/// Ghi vào chỗ người dùng vừa chọn. Trả về đường dẫn để giao diện mở thư mục.
#[cfg(not(target_os = "android"))]
fn put(_app: &AppHandle, to: FilePath, _name: &str, data: &[u8]) -> Result<String, String> {
    let path = to.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, data).map_err(|e| format!("Không lưu được file: {e}"))?;
    Ok(path.to_string_lossy().into_owned())
}

/// Android giao địa chỉ content:// chứ không phải đường dẫn, nên chỉ trả về tên file.
#[cfg(target_os = "android")]
fn put(app: &AppHandle, to: FilePath, name: &str, data: &[u8]) -> Result<String, String> {
    use std::io::Write;
    use tauri_plugin_fs::{FsExt, OpenOptions};
    let mut o = OpenOptions::new();
    o.write(true).truncate(true).create(true);
    let mut f = app.fs().open(to, o).map_err(|e| format!("Không lưu được file: {e}"))?;
    f.write_all(data).and_then(|_| f.flush()).map_err(|e| format!("Không lưu được file: {e}"))?;
    Ok(name.to_string())
}

/// Hỏi chỗ lưu một file. Trả về None nếu người dùng bấm Huỷ.
fn save_as(app: &AppHandle, name: &str, data: &[u8]) -> Result<Option<String>, String> {
    let ask = app.dialog().file().set_file_name(name);
    // Android cần biết loại file để không đổi đuôi.
    #[cfg(target_os = "android")]
    let ask = if name.ends_with(".xlsx") { ask.add_filter("Excel", &["xlsx"]) } else { ask };
    ask.blocking_save_file().map(|p| put(app, p, name, data)).transpose()
}

/// Hỏi thư mục rồi lưu các file .xlsx. Trả về None nếu người dùng bấm Huỷ.
#[tauri::command]
async fn save_sheets(app: AppHandle, files: Vec<OutFile>) -> Result<Option<Vec<String>>, String> {
    // Tạo đủ nội dung trước khi hỏi, để lỗi không để lại file dở dang.
    let built = files
        .iter()
        .map(|f| Ok((f.name.as_str(), sheet::write(&f.sheet)?)))
        .collect::<Result<Vec<_>, String>>()?;
    save_all(&app, built)
}

#[cfg(not(target_os = "android"))]
fn save_all(app: &AppHandle, built: Vec<(&str, Vec<u8>)>) -> Result<Option<Vec<String>>, String> {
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

/// Android không cho ghi cả thư mục, nên hỏi lần lượt từng file. Huỷ file nào thì bỏ qua file đó.
#[cfg(target_os = "android")]
fn save_all(app: &AppHandle, built: Vec<(&str, Vec<u8>)>) -> Result<Option<Vec<String>>, String> {
    let mut names = Vec::new();
    for (name, bytes) in built {
        names.extend(save_as(app, name, &bytes)?);
    }
    Ok(Some(names).filter(|n| !n.is_empty()))
}

#[tauri::command]
async fn save_text(app: AppHandle, name: String, text: String) -> Result<Option<String>, String> {
    save_as(&app, &name, text.as_bytes())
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

/// Các đoạn văn của file Word, để giao diện nhận ra nội dung đề cương.
#[tauri::command]
fn read_word(bytes: Vec<u8>) -> Result<Vec<String>, String> {
    sheet::read_word(&bytes)
}

#[tauri::command]
fn load_profile(store: State<Store>) -> Result<String, String> {
    store.profile()
}

#[tauri::command]
fn save_profile(store: State<Store>, json: String) -> Result<(), String> {
    store.set_profile(&json)
}

/// Điền vào mẫu đang dùng rồi hỏi chỗ lưu.
#[tauri::command]
async fn save_form(app: AppHandle, form: Form, name: String, sheets: Vec<sheet::Job>) -> Result<Option<String>, String> {
    let own = app.state::<Store>().template(form)?;
    let data = sheet::run(own.unwrap_or_else(|| built_in(form).to_vec()), &sheets)?;
    save_as(&app, &name, &data)
}

/// Mở Finder hoặc File Explorer và chọn sẵn file vừa lưu.
#[cfg(not(target_os = "android"))]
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
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("explorer")
            .raw_arg(format!("/select,\"{}\"", path.display()))
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Android đã cho người dùng tự chọn chỗ lưu, không có thư mục để mở.
#[cfg(target_os = "android")]
#[tauri::command]
fn reveal(path: String) {
    let _ = path;
}

/// Giao các file .qll cho giao diện.
#[cfg(any(windows, target_os = "macos", target_os = "android"))]
fn open_files(app: &AppHandle, paths: impl Iterator<Item = PathBuf>) {
    use tauri::Emitter;
    if let Ok(mut list) = app.state::<Opened>().0.lock() {
        list.extend(paths);
    }
    let _ = app.emit("opened-files", ());
}

/// Windows đưa file được bấm đúp vào dòng lệnh. Tham số đầu là chính ứng dụng.
#[cfg(windows)]
fn qll_args(args: impl Iterator<Item = String>) -> impl Iterator<Item = PathBuf> {
    args.skip(1).map(PathBuf::from).filter(|p| p.extension().is_some_and(|x| x.eq_ignore_ascii_case("qll")))
}

/// Windows 10 cũ có thể thiếu WebView2. Không có nó thì cửa sổ không hiện, nên phải nói rõ lý do.
#[cfg(windows)]
fn need_webview() -> bool {
    if tauri::webview_version().is_ok() {
        return false;
    }
    use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONWARNING};
    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let text = wide("Máy này thiếu Microsoft Edge WebView2 nên chưa mở được ứng dụng. Bấm OK để mở trang tải của Microsoft, cài bản Evergreen rồi mở lại ứng dụng.");
    let title = wide("Quản lý lớp học");
    unsafe { MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), MB_ICONWARNING) };
    let _ = cloud::browser("https://developer.microsoft.com/microsoft-edge/webview2/");
    true
}

#[cfg(not(target_os = "android"))]
fn read_opened(_app: &AppHandle, p: &std::path::Path) -> std::io::Result<String> {
    std::fs::read_to_string(p)
}

/// Trên Android, "đường dẫn" là địa chỉ content:// của ứng dụng đã gửi file (Zalo, Gmail, Files…).
#[cfg(target_os = "android")]
fn read_opened(app: &AppHandle, p: &std::path::Path) -> std::io::Result<String> {
    use std::io::Read;
    use tauri_plugin_fs::{FsExt, OpenOptions};
    let url = tauri::Url::parse(&p.to_string_lossy()).map_err(std::io::Error::other)?;
    let mut o = OpenOptions::new();
    o.read(true);
    let mut text = String::new();
    app.fs().open(url, o)?.read_to_string(&mut text)?;
    Ok(text)
}

/// Giao diện chỉ đọc được đúng những file hệ điều hành đã giao cho ứng dụng.
#[tauri::command]
fn take_opened(app: AppHandle, opened: State<Opened>) -> Result<Vec<String>, String> {
    let paths = std::mem::take(&mut *opened.0.lock().map_err(|e| e.to_string())?);
    paths
        .iter()
        .map(|p| read_opened(&app, p).map_err(|e| format!("Không mở được {}: {e}", p.display())))
        .collect()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(windows)]
    if need_webview() {
        return;
    }
    let builder = tauri::Builder::default();
    // Bấm đúp file khi ứng dụng đang mở: Windows chạy thêm một bản, bản đó chuyển file cho bản này rồi thoát.
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _| {
        open_files(app, qll_args(args.into_iter()));
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.unminimize();
            let _ = w.set_focus();
        }
    }));
    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_fs::init()).plugin(tauri_plugin_opener::init());
    builder
        .manage(Opened::default())
        .manage(cloud::Cloud::default())
        .manage(mydtu::Portal::default())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            app.manage(Store::new(app.path().app_data_dir()?));
            #[cfg(windows)]
            open_files(app.handle(), qll_args(std::env::args()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_classes, save_class, delete_class, list_backups, read_sheet, sheet_bytes, word_html, keep_syllabus, save_sheets, save_text, reveal, take_opened,
            load_template, set_template, load_profile, save_profile, save_form, read_workbook, read_word,
            cloud::google_status, cloud::google_sign_in, cloud::google_pick, cloud::google_cancel, cloud::google_sign_out,
            cloud::google_allow_mail, cloud::mail_files, cloud::mail_send,
            cloud::drive_list, cloud::drive_info, cloud::drive_read, cloud::drive_create, cloud::drive_write,
            cloud::drive_people, cloud::drive_share, cloud::drive_unshare, cloud::load_links, cloud::save_link,
            mydtu::mydtu_open, mydtu::mydtu_run, mydtu::mydtu_close, mydtu::mydtu_back, mydtu::mydtu_files
        ])
        .build(tauri::generate_context!())
        .expect("không khởi động được ứng dụng")
        .run(|_app, _event| {
            // Đóng ứng dụng thì đóng luôn cửa sổ MyDTU, nếu không ứng dụng vẫn chạy ngầm.
            if matches!(&_event, tauri::RunEvent::WindowEvent { label, event: tauri::WindowEvent::Destroyed, .. } if label == "main") {
                mydtu::mydtu_close(_app.clone());
            }
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                open_files(_app, urls.iter().filter_map(|u| u.to_file_path().ok()));
            }
            #[cfg(target_os = "android")]
            if let tauri::RunEvent::Opened { urls } = _event {
                // Bỏ qua liên kết của nút "Quay lại ứng dụng" trên trang đăng nhập.
                open_files(_app, urls.iter().filter(|u| u.scheme() == "content").map(|u| PathBuf::from(u.as_str())));
            }
        });
}
