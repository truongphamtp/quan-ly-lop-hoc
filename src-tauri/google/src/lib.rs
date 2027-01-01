//! Đăng nhập Google và đọc, ghi file lớp trên Google Drive.
//!
//! Mặc định chỉ xin quyền `drive.file`: ứng dụng chỉ thấy các file do chính nó tạo hoặc được người dùng chọn trong trang chọn
//! file của Google, không đọc được phần còn lại của Drive. Quyền gửi thư chỉ xin khi người dùng bắt đầu gửi.
pub mod mail;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use url::Url;

const SCOPE: &str = "https://www.googleapis.com/auth/drive.file";
const FOLDER: &str = "Quản lý lớp học";
const FOLDER_MIME: &str = "application/vnd.google-apps.folder";
const FILE_FIELDS: &str = "id,name,md5Checksum,trashed,ownedByMe,owners(emailAddress),appProperties,createdTime";
/// Lỗi bắt đầu bằng chữ này: phải đăng nhập lại.
pub const SIGNED_OUT: &str = "Phiên đăng nhập Google đã hết. Hãy đăng nhập lại.";
pub const CANCELLED: &str = "Đã huỷ đăng nhập.";

#[derive(Clone)]
pub struct Config {
    pub client_id: String,
    pub client_secret: String,
    pub auth: String,
    pub token: String,
    pub revoke: String,
    pub api: String,
}

impl Config {
    pub fn google(client_id: &str, client_secret: &str) -> Self {
        Self {
            client_id: client_id.into(),
            client_secret: client_secret.into(),
            auth: "https://accounts.google.com/o/oauth2/v2/auth".into(),
            token: "https://oauth2.googleapis.com/token".into(),
            revoke: "https://oauth2.googleapis.com/revoke".into(),
            api: "https://www.googleapis.com".into(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Session {
    pub email: String,
    pub refresh_token: String,
    /// Đã được phép gửi thư.
    #[serde(default)]
    pub mail: bool,
    #[serde(skip)]
    access: Option<(String, u64)>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DriveFile {
    pub id: String,
    pub name: String,
    pub md5: String,
    pub trashed: bool,
    pub owned: bool,
    pub owner: String,
    pub class_id: String,
    pub created: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Person {
    pub id: String,
    pub email: String,
    pub owner: bool,
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

fn agent_for(limit: Duration) -> ureq::Agent {
    ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(10)).timeout(limit).build()
}
fn agent() -> ureq::Agent {
    agent_for(Duration::from_secs(60))
}

fn random() -> Result<String, String> {
    let mut b = [0u8; 32];
    getrandom::fill(&mut b).map_err(|e| e.to_string())?;
    Ok(URL_SAFE_NO_PAD.encode(b))
}

fn text(v: &Value) -> String {
    v.as_str().unwrap_or_default().to_string()
}

fn explain(e: ureq::Error) -> String {
    match e {
        ureq::Error::Transport(_) => "Không kết nối được tới Google. Kiểm tra mạng.".into(),
        ureq::Error::Status(code, r) => {
            let v: Value = r.into_json().unwrap_or_default();
            let reason = text(&v["error"]["errors"][0]["reason"]);
            match (code, reason.as_str()) {
                (401, _) => SIGNED_OUT.into(),
                (404, _) => "Không tìm thấy file trên Google Drive, hoặc bạn không còn quyền mở.".into(),
                (403, "storageQuotaExceeded") => "Google Drive đã hết dung lượng.".into(),
                (429, _) | (403, "rateLimitExceeded" | "userRateLimitExceeded") => "Google đang giới hạn số lần gọi. Ứng dụng sẽ thử lại sau.".into(),
                (500.., _) => "Google Drive đang gặp sự cố. Ứng dụng sẽ thử lại sau.".into(),
                _ => format!("Google báo lỗi {code}: {}", text(&v["error"]["message"])),
            }
        }
    }
}

/// Trang trả về cho trình duyệt sau khi đăng nhập.
fn reply(mut s: &TcpStream, ok: bool) {
    let msg = if ok { "Xong. Bạn có thể đóng trang này và quay lại ứng dụng." } else { "Chưa đăng nhập được. Hãy quay lại ứng dụng và thử lại." };
    // Android không cho ứng dụng tự hiện lên trước trình duyệt, nên cần nút để quay lại.
    let back = if cfg!(target_os = "android") {
        "<p style=\"margin-top:32px\"><a style=\"background:#1f5f5b;color:#fff;padding:14px 24px;border-radius:10px;text-decoration:none\" href=\"intent://mo#Intent;scheme=vn.quanlylophoc.app;package=vn.quanlylophoc.app;end\">Quay lại ứng dụng</a></p>"
    } else {
        ""
    };
    let body = format!("<!doctype html><meta charset=utf-8><meta name=viewport content=\"width=device-width\"><title>Quản lý lớp học</title><body style=\"font:18px -apple-system,sans-serif;text-align:center;margin-top:20vh\">{msg}{back}");
    let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
}

/// Chờ trình duyệt gọi về. Bỏ qua mọi yêu cầu không mang đúng `state` của lần đăng nhập này.
fn wait_redirect(l: &TcpListener, state: &str, cancel: &AtomicBool) -> Result<Vec<(String, String)>, String> {
    l.set_nonblocking(true).map_err(|e| e.to_string())?;
    let end = Instant::now() + Duration::from_secs(600);
    while Instant::now() < end {
        if cancel.load(Ordering::Relaxed) {
            return Err(CANCELLED.into());
        }
        let Ok((mut s, _)) = l.accept() else {
            std::thread::sleep(Duration::from_millis(150));
            continue;
        };
        let _ = s.set_nonblocking(false);
        let _ = s.set_read_timeout(Some(Duration::from_secs(3)));
        let mut buf = Vec::new();
        let mut chunk = [0u8; 4096];
        while buf.len() < 65_536 && !buf.windows(2).any(|w| w == b"\r\n") {
            match s.read(&mut chunk) {
                Ok(n) if n > 0 => buf.extend_from_slice(&chunk[..n]),
                _ => break,
            }
        }
        let line = String::from_utf8_lossy(&buf);
        let path = line.split_whitespace().nth(1).unwrap_or("/");
        let query: Vec<(String, String)> = Url::parse(&format!("http://127.0.0.1{path}")).map(|u| u.query_pairs().into_owned().collect()).unwrap_or_default();
        if get(&query, "state") != Some(state) {
            let _ = s.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            continue;
        }
        reply(&s, get(&query, "code").is_some());
        return Ok(query);
    }
    Err("Hết thời gian chờ đăng nhập.".into())
}

fn get<'a>(q: &'a [(String, String)], k: &str) -> Option<&'a str> {
    q.iter().find(|(a, _)| a == k).map(|(_, v)| v.as_str())
}

/// Mở trình duyệt để đăng nhập. `pick` = mở trang chọn file của Google; danh sách trong đó là file được hiện sẵn.
/// `mail` = xin cả quyền gửi thư. Trả về phiên đăng nhập và mã các file người dùng đã chọn.
pub fn sign_in(c: &Config, hint: Option<&str>, pick: Option<&[String]>, mail: bool, open: impl Fn(&str) -> Result<(), String>, cancel: &AtomicBool) -> Result<(Session, Vec<String>), String> {
    let l = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let redirect = format!("http://127.0.0.1:{}", l.local_addr().map_err(|e| e.to_string())?.port());
    let (verifier, state) = (random()?, random()?);
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let scope = if mail { format!("{SCOPE} {}", mail::SCOPE) } else { SCOPE.into() };
    let mut u = Url::parse(&c.auth).map_err(|e| e.to_string())?;
    {
        let mut q = u.query_pairs_mut();
        for (k, v) in [
            ("client_id", c.client_id.as_str()),
            ("redirect_uri", &redirect),
            ("response_type", "code"),
            ("scope", &scope),
            ("code_challenge", &challenge),
            ("code_challenge_method", "S256"),
            ("state", &state),
            ("access_type", "offline"),
            ("prompt", "consent"),
        ] {
            q.append_pair(k, v);
        }
        if let Some(h) = hint {
            q.append_pair("login_hint", h);
        }
        if let Some(ids) = pick {
            q.append_pair("trigger_onepick", "true");
            if !ids.is_empty() {
                q.append_pair("file_ids", &ids.join(","));
            }
        }
    }
    open(u.as_str())?;
    let q = wait_redirect(&l, &state, cancel)?;
    let Some(code) = get(&q, "code") else {
        return Err(match get(&q, "error") {
            Some("access_denied") | None => CANCELLED.into(),
            Some(e) => format!("Google từ chối đăng nhập: {e}"),
        });
    };
    let v: Value = agent()
        .post(&c.token)
        .send_form(&[
            ("code", code),
            ("client_id", &c.client_id),
            ("client_secret", &c.client_secret),
            ("code_verifier", &verifier),
            ("redirect_uri", &redirect),
            ("grant_type", "authorization_code"),
        ])
        .map_err(explain_token)?
        .into_json()
        .map_err(|e| e.to_string())?;
    let granted = text(&v["scope"]);
    let may = |x: &str| granted.split(' ').any(|s| s == x);
    if !may(SCOPE) {
        return Err("Bạn chưa cho phép ứng dụng lưu file trên Google Drive. Hãy đăng nhập lại và đánh dấu vào ô đó.".into());
    }
    let mut s = Session { mail: may(mail::SCOPE), email: String::new(), refresh_token: text(&v["refresh_token"]), access: Some((text(&v["access_token"]), now() + v["expires_in"].as_u64().unwrap_or(0))) };
    if s.refresh_token.is_empty() {
        return Err("Google không cấp phiên đăng nhập lâu dài. Hãy thử lại.".into());
    }
    let about: Value = Drive { c, s: &mut s }.call("GET", "/drive/v3/about?fields=user(emailAddress)", None)?;
    s.email = text(&about["user"]["emailAddress"]);
    let picked = get(&q, "picked_file_ids").unwrap_or_default().split(',').map(str::trim).filter(|x| !x.is_empty()).map(String::from).collect();
    Ok((s, picked))
}

fn explain_token(e: ureq::Error) -> String {
    match e {
        ureq::Error::Status(_, r) => {
            let v: Value = r.into_json().unwrap_or_default();
            match text(&v["error"]).as_str() {
                "invalid_grant" => SIGNED_OUT.into(),
                x => format!("Google từ chối đăng nhập: {x}"),
            }
        }
        e => explain(e),
    }
}

/// Báo Google huỷ quyền của phiên này.
pub fn revoke(c: &Config, s: &Session) -> Result<(), String> {
    agent().post(&c.revoke).send_form(&[("token", &s.refresh_token)]).map(|_| ()).map_err(explain_token)
}

pub struct Drive<'a> {
    pub c: &'a Config,
    pub s: &'a mut Session,
}

fn enc(s: &str) -> String {
    url::form_urlencoded::byte_serialize(s.as_bytes()).collect()
}

fn file(v: &Value) -> DriveFile {
    DriveFile {
        id: text(&v["id"]),
        name: text(&v["name"]),
        md5: text(&v["md5Checksum"]),
        trashed: v["trashed"].as_bool().unwrap_or(false),
        owned: v["ownedByMe"].as_bool().unwrap_or(false),
        owner: text(&v["owners"][0]["emailAddress"]),
        class_id: text(&v["appProperties"]["classId"]),
        created: text(&v["createdTime"]),
    }
}

fn token(c: &Config, s: &mut Session) -> Result<String, String> {
    if let Some((t, until)) = &s.access {
        if *until > now() + 60 {
            return Ok(t.clone());
        }
    }
    let v: Value = agent()
        .post(&c.token)
        .send_form(&[
            ("client_id", &c.client_id),
            ("client_secret", &c.client_secret),
            ("refresh_token", &s.refresh_token),
            ("grant_type", "refresh_token"),
        ])
        .map_err(explain_token)?
        .into_json()
        .map_err(|e| e.to_string())?;
    let t = text(&v["access_token"]);
    s.access = Some((t.clone(), now() + v["expires_in"].as_u64().unwrap_or(0)));
    Ok(t)
}

impl Drive<'_> {
    fn request(&mut self, method: &str, path: &str) -> Result<ureq::Request, String> {
        let t = token(self.c, self.s)?;
        Ok(agent().request(method, &format!("{}{path}", self.c.api)).set("Authorization", &format!("Bearer {t}")))
    }

    fn call(&mut self, method: &str, path: &str, body: Option<Value>) -> Result<Value, String> {
        let r = self.request(method, path)?;
        let r = match body {
            Some(b) => r.send_json(b),
            None => r.call(),
        }
        .map_err(explain)?;
        let s = r.into_string().map_err(|e| e.to_string())?;
        if s.is_empty() { Ok(Value::Null) } else { serde_json::from_str(&s).map_err(|e| e.to_string()) }
    }

    fn search(&mut self, q: &str) -> Result<Vec<Value>, String> {
        let mut out = Vec::new();
        let mut page = String::new();
        loop {
            let v = self.call("GET", &format!("/drive/v3/files?pageSize=200&orderBy=createdTime&fields=nextPageToken,files({FILE_FIELDS})&q={}{page}", enc(q)), None)?;
            out.extend(v["files"].as_array().cloned().unwrap_or_default());
            match v["nextPageToken"].as_str() {
                Some(t) => page = format!("&pageToken={}", enc(t)),
                None => return Ok(out),
            }
        }
    }

    /// Các lớp ứng dụng mở được, cũ nhất trước.
    pub fn list(&mut self) -> Result<Vec<DriveFile>, String> {
        let all = self.search("trashed=false and appProperties has { key='kind' and value='class' }")?;
        Ok(all.iter().map(file).filter(|f| !f.class_id.is_empty()).collect())
    }

    pub fn info(&mut self, id: &str) -> Result<DriveFile, String> {
        Ok(file(&self.call("GET", &format!("/drive/v3/files/{}?fields={FILE_FIELDS}", enc(id)), None)?))
    }

    pub fn read(&mut self, id: &str) -> Result<String, String> {
        let r = self.request("GET", &format!("/drive/v3/files/{}?alt=media", enc(id)))?.call().map_err(explain)?;
        let mut s = String::new();
        r.into_reader().take(64 << 20).read_to_string(&mut s).map_err(|_| "Tải dữ liệu từ Google Drive bị gián đoạn.".to_string())?;
        Ok(s)
    }

    fn folder(&mut self) -> Result<String, String> {
        let found = self.search(&format!("trashed=false and mimeType='{FOLDER_MIME}' and appProperties has {{ key='kind' and value='folder' }}"))?;
        if let Some(f) = found.first() {
            return Ok(text(&f["id"]));
        }
        let v = self.call("POST", "/drive/v3/files?fields=id", Some(json!({"name": FOLDER, "mimeType": FOLDER_MIME, "appProperties": {"kind": "folder"}})))?;
        Ok(text(&v["id"]))
    }

    pub fn create(&mut self, name: &str, class_id: &str, data: &str) -> Result<DriveFile, String> {
        let meta = json!({
            "name": name, "mimeType": "application/json", "parents": [self.folder()?],
            "appProperties": {"kind": "class", "classId": class_id},
            // Người được mời sửa được dữ liệu nhưng không mời thêm người khác.
            "writersCanShare": false,
        });
        let b = format!("qllh{}", random()?);
        let body = format!("--{b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{meta}\r\n--{b}\r\nContent-Type: application/json\r\n\r\n{data}\r\n--{b}--");
        let r = self
            .request("POST", &format!("/upload/drive/v3/files?uploadType=multipart&fields={FILE_FIELDS}"))?
            .set("Content-Type", &format!("multipart/related; boundary={b}"))
            .send_string(&body)
            .map_err(explain)?;
        Ok(file(&r.into_json().map_err(|e| e.to_string())?))
    }

    pub fn write(&mut self, id: &str, data: &str) -> Result<DriveFile, String> {
        let r = self
            .request("PATCH", &format!("/upload/drive/v3/files/{}?uploadType=media&fields={FILE_FIELDS}", enc(id)))?
            .set("Content-Type", "application/json")
            .send_string(data)
            .map_err(explain)?;
        Ok(file(&r.into_json().map_err(|e| e.to_string())?))
    }

    pub fn people(&mut self, id: &str) -> Result<Vec<Person>, String> {
        let v = self.call("GET", &format!("/drive/v3/files/{}/permissions?pageSize=100&fields=permissions(id,emailAddress,role,type)", enc(id)), None)?;
        let all = v["permissions"].as_array().cloned().unwrap_or_default();
        Ok(all.iter().filter(|p| p["type"] == "user").map(|p| Person { id: text(&p["id"]), email: text(&p["emailAddress"]), owner: p["role"] == "owner" }).collect())
    }

    /// Google gửi email mời kèm lời nhắn.
    pub fn share(&mut self, id: &str, email: &str, message: &str) -> Result<(), String> {
        let path = format!("/drive/v3/files/{}/permissions?sendNotificationEmail=true&emailMessage={}", enc(id), enc(message));
        self.call("POST", &path, Some(json!({"type": "user", "role": "writer", "emailAddress": email}))).map(|_| ())
    }

    pub fn unshare(&mut self, id: &str, person: &str) -> Result<(), String> {
        self.call("DELETE", &format!("/drive/v3/files/{}/permissions/{}", enc(id), enc(person)), None).map(|_| ())
    }
}
