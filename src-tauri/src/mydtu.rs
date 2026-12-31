//! Mở MyDTU trong cửa sổ riêng để người dùng tự đăng nhập, rồi đọc những trang họ xem được.
//! Trang của trường không gọi được lệnh nào của ứng dụng: cửa sổ này không nằm trong `capabilities`.
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::AppHandle;

/// File Excel hoặc Word tải về trong cửa sổ MyDTU, chờ giao diện đến lấy.
#[derive(Serialize)]
pub struct Got {
    name: String,
    bytes: Vec<u8>,
}

#[derive(Default)]
pub struct Portal {
    #[cfg_attr(target_os = "android", allow(dead_code))]
    going: Mutex<Vec<(String, PathBuf)>>,
    got: Mutex<Vec<Got>>,
}

/// Lấy các file vừa tải trong cửa sổ MyDTU.
#[tauri::command]
pub fn mydtu_files(portal: tauri::State<Portal>) -> Result<Vec<Got>, String> {
    Ok(std::mem::take(&mut *portal.got.lock().map_err(|e| e.to_string())?))
}

#[cfg(target_os = "android")]
mod window {
    use super::*;
    const NO: &str = "Bản Android chưa lấy được dữ liệu từ MyDTU. Hãy dùng bản máy tính, dữ liệu sẽ sang điện thoại qua Google.";
    #[tauri::command]
    pub async fn mydtu_open(_app: AppHandle, _page: Option<String>) -> Result<(), String> {
        Err(NO.into())
    }
    #[tauri::command]
    pub async fn mydtu_run(_app: AppHandle, _js: String) -> Result<String, String> {
        Err(NO.into())
    }
    #[tauri::command]
    pub fn mydtu_close(_app: AppHandle) {}
    #[tauri::command]
    pub fn mydtu_back(_app: AppHandle) {}
}

#[cfg(not(target_os = "android"))]
mod window {
    use super::*;
    use std::time::Duration;
    use tauri::webview::{DownloadEvent, NewWindowResponse};
    use tauri::{Emitter, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

    const LABEL: &str = "mydtu";

    /// Bản thử trên máy lập trình được trỏ sang trang giả lập; bản phát hành luôn là trang của trường.
    fn site() -> Url {
        #[cfg(debug_assertions)]
        if let Some(u) = std::env::var("QLLH_MYDTU").ok().and_then(|u| Url::parse(&u).ok()) {
            return u;
        }
        Url::parse("https://mydtu.duytan.edu.vn/").expect("địa chỉ MyDTU")
    }

    fn portal(app: &AppHandle) -> Result<WebviewWindow, String> {
        app.get_webview_window(LABEL).ok_or_else(|| "Cửa sổ MyDTU đã đóng.".into())
    }

    /// Chỉ nhận loại file ứng dụng đọc được; file khác vẫn tải về thư mục Tải xuống như bình thường.
    pub fn wanted(name: &str) -> bool {
        let name = name.to_lowercase();
        [".xls", ".xlsx", ".doc", ".docx"].iter().any(|x| name.ends_with(x))
    }

    fn download(app: &AppHandle, event: DownloadEvent<'_>) {
        let state = app.state::<Portal>();
        match event {
            DownloadEvent::Requested { url, destination } => {
                let Some(name) = destination.file_name().map(|n| n.to_string_lossy().into_owned()).filter(|n| wanted(n)) else { return };
                let Ok(mut going) = state.going.lock() else { return };
                // Mỗi file một thư mục riêng để giữ đúng tên file, vì tên có mã lớp.
                let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
                let Ok(cache) = app.path().app_cache_dir() else { return };
                let dir = cache.join("mydtu").join(format!("{stamp}-{}", going.len()));
                if std::fs::create_dir_all(&dir).is_err() {
                    return;
                }
                *destination = dir.join(name);
                going.push((url.to_string(), destination.clone()));
            }
            // macOS không cho biết đường dẫn khi tải xong, nên tra lại theo địa chỉ.
            DownloadEvent::Finished { url, success, .. } => {
                let found = state.going.lock().ok().and_then(|mut g| g.iter().position(|x| x.0 == url.as_str()).map(|i| g.remove(i)));
                let Some((_, path)) = found else { return };
                let bytes = std::fs::read(&path).ok().filter(|b| success && !b.is_empty());
                // File có thông tin sinh viên, không để lại trong thư mục tạm.
                if let Some(dir) = path.parent() {
                    let _ = std::fs::remove_dir_all(dir);
                }
                if let (Some(bytes), Ok(mut got)) = (bytes, state.got.lock()) {
                    got.push(Got { name: path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(), bytes });
                }
                let _ = app.emit_to("main", "mydtu-files", ());
            }
            _ => {}
        }
    }

    /// `page` là đường dẫn trong MyDTU; không có thì chỉ mở hoặc đưa cửa sổ lên trước.
    #[tauri::command]
    pub async fn mydtu_open(app: AppHandle, page: Option<String>) -> Result<(), String> {
        let to = page.as_deref().map(|p| site().join(p).map_err(|e| e.to_string())).transpose()?;
        if to.as_ref().is_some_and(|u| u.origin() != site().origin()) {
            return Err("Địa chỉ không thuộc MyDTU.".into());
        }
        if let Some(w) = app.get_webview_window(LABEL) {
            return match to {
                Some(u) => w.navigate(u),
                None => w.unminimize().and_then(|_| w.set_focus()),
            }
            .map_err(|e| e.to_string());
        }
        let (files, popup) = (app.clone(), app.clone());
        #[allow(unused_mut)]
        let mut window = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::External(to.unwrap_or_else(site)));
        // Trên Linux hai cửa sổ chung vùng dữ liệu thì cửa sổ chính giành mất file tải về.
        #[cfg(target_os = "linux")]
        if let Ok(dir) = app.path().app_cache_dir() {
            window = window.data_directory(dir.join("web-mydtu"));
        }
        window
            .title("MyDTU")
            .inner_size(1100.0, 760.0)
            .on_download(move |_, event| {
                download(&files, event);
                true
            })
            // Liên kết mở thẻ mới: xem ngay trong cửa sổ này để vẫn nhận được file.
            .on_new_window(move |url, _| {
                if let Some(w) = popup.get_webview_window(LABEL) {
                    let _ = w.navigate(url);
                }
                NewWindowResponse::Deny
            })
            .build()
            .map(|_| ())
            .map_err(|e| format!("Không mở được cửa sổ MyDTU: {e}"))
    }

    /// Chạy một đoạn mã đọc trang và trả về kết quả dạng JSON. Chỉ chạy khi cửa sổ đang ở đúng trang MyDTU.
    #[tauri::command]
    pub async fn mydtu_run(app: AppHandle, js: String) -> Result<String, String> {
        let w = portal(&app)?;
        if w.url().map_err(|e| e.to_string())?.origin() != site().origin() {
            return Ok("null".into());
        }
        let (tx, rx) = std::sync::mpsc::channel();
        w.eval_with_callback(js, move |r| void(tx.send(r))).map_err(|e| e.to_string())?;
        // Trang đang chuyển thì lệnh có thể không bao giờ trả lời; giao diện sẽ hỏi lại.
        tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(4)).unwrap_or_else(|_| "null".into()))
            .await
            .map(|r| if r.is_empty() { "null".into() } else { r })
            .map_err(|e| e.to_string())
    }
    fn void<T>(_: T) {}

    #[tauri::command]
    pub fn mydtu_close(app: AppHandle) {
        if let Some(w) = app.get_webview_window(LABEL) {
            let _ = w.close();
        }
    }

    /// Đưa cửa sổ chính lên trước sau khi người dùng đăng nhập xong.
    #[tauri::command]
    pub fn mydtu_back(app: AppHandle) {
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.set_focus();
        }
    }

    #[cfg(test)]
    mod tests {
        #[test]
        fn chi_nhan_file_doc_duoc() {
            assert!(super::wanted("DiemDanh_IB404F.xls") && super::wanted("De cuong.DOCX"));
            assert!(!super::wanted("thong-bao.pdf") && !super::wanted("x.exe") && !super::wanted("xls"));
        }
    }
}
pub use window::*;
