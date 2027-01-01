//! Lệnh Google Drive cho giao diện. Gọi mạng trên luồng riêng để không làm đơ cửa sổ.
use crate::store::Store;
use google::mail::{self, Attachment, Mail, Outcome};
use google::{Config, Drive, DriveFile, Person, Session};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager, State};

#[derive(Default)]
pub struct Cloud {
    session: Mutex<Option<Session>>,
    cancel: AtomicBool,
    /// File đính kèm của đợt thư đang gửi, đưa vào một lần để không phải chuyển lại cho từng thư.
    files: Mutex<Vec<Attachment>>,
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
pub struct Signed {
    email: String,
    mail: bool,
}

#[derive(Serialize)]
pub struct Status {
    available: bool,
    email: Option<String>,
    /// Đã được phép gửi thư.
    mail: bool,
}

#[tauri::command]
pub fn google_status(store: State<Store>, cloud: State<Cloud>) -> Result<Status, String> {
    let mut s = cloud.session.lock().map_err(|e| e.to_string())?;
    let available = config().is_some();
    if s.is_none() && available {
        *s = store.google()?.and_then(|t| serde_json::from_str(&t).ok());
    }
    Ok(Status { available, email: s.as_ref().map(|s| s.email.clone()), mail: s.as_ref().is_some_and(|s| s.mail) })
}

fn keep(app: &AppHandle, s: Session) -> Result<(), String> {
    app.state::<Store>().set_google(Some(&serde_json::to_string(&s).map_err(|e| e.to_string())?))?;
    *app.state::<Cloud>().session.lock().map_err(|e| e.to_string())? = Some(s);
    Ok(())
}

#[tauri::command]
pub async fn google_sign_in(app: AppHandle) -> Result<Signed, String> {
    work(move || {
        let c = config().ok_or("Bản cài này chưa có phần đăng nhập Google.")?;
        let cloud = app.state::<Cloud>();
        cloud.cancel.store(false, Ordering::Relaxed);
        // Đăng nhập lại thì xin đủ các quyền đang có, để không mất quyền gửi thư.
        let mail = may_mail(&cloud)?;
        let (s, _) = google::sign_in(&c, None, None, mail, |u| open_page(&app, u), &cloud.cancel)?;
        let out = Signed { email: s.email.clone(), mail: s.mail };
        keep(&app, s)?;
        Ok(out)
    })
    .await
}

fn may_mail(cloud: &Cloud) -> Result<bool, String> {
    Ok(cloud.session.lock().map_err(|e| e.to_string())?.as_ref().is_some_and(|s| s.mail))
}

/// Xin quyền gửi thư, chỉ gọi khi người dùng bấm nút cho phép. Chưa đăng nhập thì đăng nhập luôn.
#[tauri::command]
pub async fn google_allow_mail(app: AppHandle) -> Result<Signed, String> {
    work(move || {
        let c = config().ok_or("Bản cài này chưa có phần đăng nhập Google.")?;
        let cloud = app.state::<Cloud>();
        let email = cloud.session.lock().map_err(|e| e.to_string())?.as_ref().map(|s| s.email.clone());
        cloud.cancel.store(false, Ordering::Relaxed);
        let (s, _) = google::sign_in(&c, email.as_deref(), None, true, |u| open_page(&app, u), &cloud.cancel)?;
        if let Some(email) = email.filter(|e| *e != s.email) {
            return Err(format!("Bạn vừa chọn tài khoản {}, nhưng ứng dụng đang dùng {email}. Hãy chọn lại đúng tài khoản.", s.email));
        }
        if !s.mail {
            return Err("Bạn chưa cho phép gửi thư. Hãy thử lại và đánh dấu vào ô cho phép gửi email.".into());
        }
        let out = Signed { email: s.email.clone(), mail: true };
        keep(&app, s)?;
        Ok(out)
    })
    .await
}

#[tauri::command]
pub fn mail_files(cloud: State<Cloud>, files: Vec<Attachment>) -> Result<(), String> {
    *cloud.files.lock().map_err(|e| e.to_string())? = files;
    Ok(())
}

/// Gửi một thư. Lỗi nằm trong kết quả để giao diện biết nên dừng hay gửi tiếp người sau.
#[tauri::command]
pub async fn mail_send(app: AppHandle, mail: Mail) -> Result<Outcome, String> {
    work(move || {
        let fail = |error: String| Ok(Outcome { stop: true, error, ..Default::default() });
        let Some(c) = config() else { return fail(NEED_SIGN_IN.into()) };
        let cloud = app.state::<Cloud>();
        let raw = match mail::build(&mail, &cloud.files.lock().map_err(|e| e.to_string())?) {
            Ok(r) => r,
            Err(error) => return Ok(Outcome { error, ..Default::default() }),
        };
        let token = match cloud.session.lock().map_err(|e| e.to_string())?.as_mut() {
            Some(s) => mail::access(&c, s),
            None => return fail(NEED_SIGN_IN.into()),
        };
        match token {
            Ok(t) => Ok(mail::send(&c, &t, &raw, &[Duration::from_secs(3), Duration::from_secs(10)])),
            Err(e) => fail(e),
        }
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
        let mail = may_mail(&cloud)?;
        let (s, picked) = google::sign_in(&c, Some(&email), Some(&ids), mail, |u| open_page(&app, u), &cloud.cancel)?;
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
