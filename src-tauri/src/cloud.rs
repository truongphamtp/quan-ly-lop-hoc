//! Lệnh Google Drive cho giao diện. Gọi mạng trên luồng riêng để không làm đơ cửa sổ.
use crate::store::Store;
use google::{Config, Drive, DriveFile, Person, Session};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};

#[derive(Default)]
pub struct Cloud {
    session: Mutex<Option<Session>>,
    cancel: AtomicBool,
}

/// Mã ứng dụng đăng ký với Google, đưa vào lúc tạo bản cài. Không có thì phần Google bị ẩn.
fn config() -> Option<Config> {
    #[cfg(debug_assertions)]
    if let Ok(base) = std::env::var("QLLH_FAKE_GOOGLE") {
        let mut c = Config::google("thu", "thu");
        c.auth = format!("{base}/auth");
        c.token = format!("{base}/token");
        c.revoke = format!("{base}/revoke");
        c.api = base;
        return Some(c);
    }
    match (option_env!("GOOGLE_CLIENT_ID"), option_env!("GOOGLE_CLIENT_SECRET")) {
        (Some(id), Some(secret)) if !id.is_empty() && !secret.is_empty() => Some(Config::google(id, secret)),
        _ => None,
    }
}

#[cfg(target_os = "android")]
fn open_page(app: &AppHandle, url: &str) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener().open_url(url, None::<&str>).map_err(|e| format!("Không mở được trình duyệt: {e}"))
}
#[cfg(not(target_os = "android"))]
fn open_page(_app: &AppHandle, url: &str) -> Result<(), String> {
    browser(url)
}

#[cfg(not(target_os = "android"))]
pub fn browser(url: &str) -> Result<(), String> {
    let mut c = if cfg!(target_os = "macos") {
        std::process::Command::new("open")
    } else if cfg!(windows) {
        let mut c = std::process::Command::new("rundll32");
        c.arg("url.dll,FileProtocolHandler");
        c
    } else {
        std::process::Command::new("xdg-open")
    };
    c.arg(url).spawn().map(|_| ()).map_err(|e| format!("Không mở được trình duyệt: {e}"))
}

async fn work<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

const NEED_SIGN_IN: &str = "Chưa đăng nhập Google.";

/// Chạy một việc trên Drive bằng phiên đang có.
async fn drive<T: Send + 'static>(app: AppHandle, f: impl FnOnce(&mut Drive) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    work(move || {
        let c = config().ok_or(NEED_SIGN_IN)?;
        let cloud = app.state::<Cloud>();
        let mut s = cloud.session.lock().map_err(|e| e.to_string())?;
        let s = s.as_mut().ok_or(NEED_SIGN_IN)?;
        f(&mut Drive { c: &c, s })
    })
    .await
}

#[derive(Serialize)]
pub struct Status {
    available: bool,
    email: Option<String>,
}

#[tauri::command]
pub fn google_status(store: State<Store>, cloud: State<Cloud>) -> Result<Status, String> {
    let mut s = cloud.session.lock().map_err(|e| e.to_string())?;
    let available = config().is_some();
    if s.is_none() && available {
        *s = store.google()?.and_then(|t| serde_json::from_str(&t).ok());
    }
    Ok(Status { available, email: s.as_ref().map(|s| s.email.clone()) })
}

fn keep(app: &AppHandle, s: Session) -> Result<(), String> {
    app.state::<Store>().set_google(Some(&serde_json::to_string(&s).map_err(|e| e.to_string())?))?;
    *app.state::<Cloud>().session.lock().map_err(|e| e.to_string())? = Some(s);
    Ok(())
}

#[tauri::command]
pub async fn google_sign_in(app: AppHandle) -> Result<String, String> {
    work(move || {
        let c = config().ok_or("Bản cài này chưa có phần đăng nhập Google.")?;
        let cloud = app.state::<Cloud>();
        cloud.cancel.store(false, Ordering::Relaxed);
        let (s, _) = google::sign_in(&c, None, None, |u| open_page(&app, u), &cloud.cancel)?;
        let email = s.email.clone();
        keep(&app, s)?;
        Ok(email)
    })
    .await
}

/// Mở trang chọn file của Google để nhận lớp được người khác chia sẻ.
#[tauri::command]
pub async fn google_pick(app: AppHandle, ids: Vec<String>) -> Result<Vec<String>, String> {
    work(move || {
        let c = config().ok_or(NEED_SIGN_IN)?;
        let cloud = app.state::<Cloud>();
        let email = cloud.session.lock().map_err(|e| e.to_string())?.as_ref().map(|s| s.email.clone()).ok_or(NEED_SIGN_IN)?;
        cloud.cancel.store(false, Ordering::Relaxed);
        let (s, picked) = google::sign_in(&c, Some(&email), Some(&ids), |u| open_page(&app, u), &cloud.cancel)?;
        if s.email != email {
            return Err(format!("Bạn vừa chọn tài khoản {}, nhưng ứng dụng đang dùng {email}. Hãy chọn lại đúng tài khoản.", s.email));
        }
        keep(&app, s)?;
        Ok(picked)
    })
    .await
}

#[tauri::command]
pub fn google_cancel(cloud: State<Cloud>) {
    cloud.cancel.store(true, Ordering::Relaxed);
}

/// Xoá phiên trên máy này, kể cả khi không báo được cho Google.
#[tauri::command]
pub async fn google_sign_out(app: AppHandle) -> Result<(), String> {
    work(move || {
        let s = app.state::<Cloud>().session.lock().map_err(|e| e.to_string())?.take();
        app.state::<Store>().set_google(None)?;
        if let (Some(c), Some(s)) = (config(), s) {
            let _ = google::revoke(&c, &s);
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn drive_list(app: AppHandle) -> Result<Vec<DriveFile>, String> {
    drive(app, |d| d.list()).await
}
#[tauri::command]
pub async fn drive_info(app: AppHandle, id: String) -> Result<DriveFile, String> {
    drive(app, move |d| d.info(&id)).await
}
#[tauri::command]
pub async fn drive_read(app: AppHandle, id: String) -> Result<String, String> {
    drive(app, move |d| d.read(&id)).await
}
#[tauri::command]
pub async fn drive_create(app: AppHandle, name: String, class_id: String, data: String) -> Result<DriveFile, String> {
    drive(app, move |d| d.create(&name, &class_id, &data)).await
}
#[tauri::command]
pub async fn drive_write(app: AppHandle, id: String, data: String) -> Result<DriveFile, String> {
    drive(app, move |d| d.write(&id, &data)).await
}
#[tauri::command]
pub async fn drive_people(app: AppHandle, id: String) -> Result<Vec<Person>, String> {
    drive(app, move |d| d.people(&id)).await
}
#[tauri::command]
pub async fn drive_share(app: AppHandle, id: String, email: String, message: String) -> Result<(), String> {
    drive(app, move |d| d.share(&id, &email, &message)).await
}
#[tauri::command]
pub async fn drive_unshare(app: AppHandle, id: String, person: String) -> Result<(), String> {
    drive(app, move |d| d.unshare(&id, &person)).await
}

#[tauri::command]
pub fn load_links(store: State<Store>) -> Result<Vec<String>, String> {
    store.links()
}
#[tauri::command]
pub fn save_link(store: State<Store>, id: String, json: String) -> Result<(), String> {
    store.set_link(&id, &json)
}
