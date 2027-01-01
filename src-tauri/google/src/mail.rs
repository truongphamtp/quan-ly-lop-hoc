//! Gửi thư qua Gmail của người dùng. Quyền `gmail.send` chỉ cho gửi, không đọc được hộp thư.
use crate::{agent_for, random, text, token, Config, Session, SIGNED_OUT};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::Duration;

pub const SCOPE: &str = "https://www.googleapis.com/auth/gmail.send";

#[derive(Deserialize, Clone)]
pub struct Attachment {
    pub name: String,
    pub mime: String,
    /// Nội dung file dạng base64.
    pub data: String,
}

#[derive(Deserialize, Clone)]
pub struct Mail {
    pub name: String,
    pub email: String,
    pub subject: String,
    pub body: String,
    /// Bản có trình bày; rỗng thì chỉ gửi chữ thường.
    #[serde(default)]
    pub html: String,
}

/// Kết quả gửi một thư.
#[derive(Serialize, Debug, PartialEq, Default)]
pub struct Outcome {
    pub sent: bool,
    /// Mất mạng giữa chừng: thư có thể đã đi, nên không được tự gửi lại.
    pub unsure: bool,
    /// Lỗi chung, những thư sau cũng sẽ hỏng.
    pub stop: bool,
    pub error: String,
}

/// Chỉ nhận địa chỉ thường gặp, để không ai chèn được thêm người nhận hay dòng tiêu đề khác.
pub fn valid(email: &str) -> bool {
    let Some((user, host)) = email.split_once('@') else { return false };
    let ok = |s: &str, more: &str| !s.is_empty() && !s.starts_with('.') && !s.ends_with('.') && !s.contains("..") && s.chars().all(|c| c.is_ascii_alphanumeric() || more.contains(c));
    email.len() <= 254 && ok(user, "!#$%&'*+-/=?^_`{|}~.") && ok(host, "-.") && host.contains('.')
}

/// Chữ có dấu trong tiêu đề thư: từng đoạn ngắn base64, cắt đúng ranh giới ký tự.
fn header(s: &str) -> String {
    let clean: String = s.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    let mut parts = vec![String::new()];
    for c in clean.trim().chars() {
        if parts[parts.len() - 1].len() + c.len_utf8() > 42 {
            parts.push(String::new());
        }
        let last = parts.len() - 1;
        parts[last].push(c);
    }
    parts.iter().map(|p| format!("=?UTF-8?B?{}?=", STANDARD.encode(p))).collect::<Vec<_>>().join("\r\n ")
}

fn lines(b64: &str) -> String {
    b64.as_bytes().chunks(76).map(|c| std::str::from_utf8(c).unwrap_or_default()).collect::<Vec<_>>().join("\r\n")
}

pub fn build(m: &Mail, files: &[Attachment]) -> Result<String, String> {
    if !valid(&m.email) {
        return Err(format!("Địa chỉ “{}” không đúng.", m.email));
    }
    let to = if m.name.trim().is_empty() { m.email.clone() } else { format!("{}\r\n <{}>", header(&m.name), m.email) };
    let body = m.body.replace("\r\n", "\n").replace('\n', "\r\n");
    let text = |kind: &str, s: &str| format!("Content-Type: text/{kind}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n{}\r\n", lines(&STANDARD.encode(s)));
    let mut part = text("plain", &body);
    if !m.html.is_empty() {
        // Nơi không hiện được HTML (đồng hồ, thông báo) sẽ dùng bản chữ thường.
        let b = format!("alt{}", random()?);
        let html = format!("<!doctype html><html lang=\"vi\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"></head><body style=\"margin:0\">{}</body></html>", m.html);
        part = format!("Content-Type: multipart/alternative; boundary=\"{b}\"\r\n\r\n--{b}\r\n{part}--{b}\r\n{}--{b}--\r\n", text("html", &html));
    }
    let mut out = format!("To: {to}\r\nSubject: {}\r\nMIME-Version: 1.0\r\n", header(&m.subject));
    if files.is_empty() {
        return Ok(out + &part);
    }
    let b = format!("qllh{}", random()?);
    out += &format!("Content-Type: multipart/mixed; boundary=\"{b}\"\r\n\r\n--{b}\r\n{part}");
    for f in files {
        let mime = if f.mime.contains('/') && f.mime.chars().all(|c| c.is_ascii_alphanumeric() || "/.+-".contains(c)) { f.mime.as_str() } else { "application/octet-stream" };
        let name: String = f.name.bytes().map(|x| if x.is_ascii_alphanumeric() || b"._-".contains(&x) { (x as char).to_string() } else { format!("%{x:02X}") }).collect();
        // Kiểm tra lại để không có ký tự lạ nào lọt vào thư.
        let data = STANDARD.encode(STANDARD.decode(&f.data).map_err(|_| format!("Không đọc được file {}.", f.name))?);
        out += &format!("--{b}\r\nContent-Type: {mime}\r\nContent-Disposition: attachment;\r\n filename*=UTF-8''{name}\r\nContent-Transfer-Encoding: base64\r\n\r\n{}\r\n", lines(&data));
    }
    Ok(out + &format!("--{b}--\r\n"))
}

/// Mã truy cập để gửi. Lấy riêng để lúc gửi không chặn việc đồng bộ Drive.
pub fn access(c: &Config, s: &mut Session) -> Result<String, String> {
    token(c, s)
}

fn stop(error: &str) -> Outcome {
    Outcome { stop: true, error: error.into(), ..Default::default() }
}

fn explain(code: u16, v: &Value) -> Outcome {
    let reason = text(&v["error"]["errors"][0]["reason"]);
    let message = text(&v["error"]["message"]);
    match (code, reason.as_str()) {
        (401, _) => stop(SIGNED_OUT),
        (403, "accessNotConfigured") => stop("Chức năng gửi thư chưa được bật cho ứng dụng: cần bật Gmail API trong dự án Google Cloud."),
        (403, "insufficientPermissions") => stop("Tài khoản này chưa cho phép ứng dụng gửi thư. Hãy bấm “Cho phép gửi thư”."),
        (403, "domainPolicy") => stop("Cơ quan quản lý tài khoản này không cho phép gửi thư qua ứng dụng."),
        (429, _) | (403, "dailyLimitExceeded" | "rateLimitExceeded" | "userRateLimitExceeded") => stop("Gmail đang giới hạn số thư gửi đi. Tài khoản Gmail thường gửi được khoảng 500 thư mỗi ngày. Hãy gửi tiếp những người còn lại sau."),
        (413, _) => stop("File đính kèm quá lớn."),
        (400, "failedPrecondition") => stop("Tài khoản Google này chưa có hộp thư Gmail."),
        // Máy chủ hỏng giữa chừng thì không biết thư đã đi hay chưa.
        (500.., _) => Outcome { unsure: true, stop: true, error: "Gmail đang gặp sự cố.".into(), ..Default::default() },
        (400, _) => Outcome { error: format!("Gmail không nhận thư này: {message}"), ..Default::default() },
        _ => stop(&format!("Gmail báo lỗi {code}: {message}")),
    }
}

/// Gửi một thư. Khi Google báo gọi quá nhanh thì chờ một chút rồi thử lại.
pub fn send(c: &Config, access: &str, raw: &str, waits: &[Duration]) -> Outcome {
    let url = format!("{}/upload/gmail/v1/users/me/messages/send?uploadType=media", c.api);
    let mut waits = waits.iter();
    loop {
        let r = agent_for(Duration::from_secs(240)).post(&url).set("Authorization", &format!("Bearer {access}")).set("Content-Type", "message/rfc822").send_string(raw);
        match r {
            Ok(_) => return Outcome { sent: true, ..Default::default() },
            Err(ureq::Error::Status(code, r)) => {
                let v: Value = r.into_json().unwrap_or_default();
                let fast = code == 429 || (code == 403 && matches!(text(&v["error"]["errors"][0]["reason"]).as_str(), "rateLimitExceeded" | "userRateLimitExceeded"));
                match waits.next() {
                    Some(t) if fast => std::thread::sleep(*t),
                    _ => return explain(code, &v),
                }
            }
            Err(ureq::Error::Transport(t)) => {
                let before = matches!(t.kind(), ureq::ErrorKind::Dns | ureq::ErrorKind::ConnectionFailed | ureq::ErrorKind::ProxyConnect);
                return Outcome { unsure: !before, stop: true, error: "Không kết nối được tới Google. Kiểm tra mạng.".into(), ..Default::default() };
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    fn mail(email: &str) -> Mail {
        Mail { name: "Nguyễn Văn An".into(), email: email.into(), subject: "[IB404] Nhắc nộp bài thuyết trình nhóm trước buổi học thứ mười hai".into(), body: "Chào An,\nNộp bài nhé.".into(), html: String::new() }
    }

    #[test]
    fn checks_addresses() {
        for x in ["an@gmail.com", "a.b+c@dtu.edu.vn", "x_1@sub.example.com"] {
            assert!(valid(x), "{x}");
        }
        for x in ["", "an", "an@gmail", "an@gmail..com", "a b@gmail.com", "an@gmail.com, b@x.vn", "an@gmail.com\r\nBcc: b@x.vn", "<an@gmail.com>", "ân@gmail.com", "an.@gmail.com", "a@b@c.vn"] {
            assert!(!valid(x), "{x}");
            assert!(build(&mail(x), &[]).is_err());
        }
    }

    fn decode(h: &str) -> String {
        h.split("\r\n ").map(|p| String::from_utf8(STANDARD.decode(p.trim_start_matches("=?UTF-8?B?").trim_end_matches("?=")).unwrap()).unwrap()).collect()
    }

    #[test]
    fn builds_plain_mail() {
        let raw = build(&mail("an@gmail.com"), &[]).unwrap();
        assert!(raw.is_ascii() && raw.split("\r\n").all(|l| l.len() <= 78));
        let subject = raw.split("Subject: ").nth(1).unwrap().split("\r\nMIME").next().unwrap();
        assert_eq!(decode(subject), mail("").subject);
        let body = raw.split("\r\n\r\n").nth(1).unwrap().replace("\r\n", "");
        assert_eq!(String::from_utf8(STANDARD.decode(body).unwrap()).unwrap(), "Chào An,\r\nNộp bài nhé.");
    }

    #[test]
    fn keeps_headers_closed() {
        let m = Mail { name: "A\r\nBcc: x@y.vn".into(), subject: "B\r\nBcc: x@y.vn".into(), ..mail("an@gmail.com") };
        let f = Attachment { name: "a\"\r\nX: 1 đề.pdf".into(), mime: "text/html\r\nX: 1".into(), data: "aGk=".into() };
        let raw = build(&m, &[f]).unwrap();
        assert!(!raw.contains("Bcc") && !raw.contains("\nX:"));
        assert!(raw.contains("filename*=UTF-8''a%22%0D%0AX%3A%201%20%C4%91%E1%BB%81.pdf") && raw.contains("application/octet-stream"));
        assert!(build(&mail("an@gmail.com"), &[Attachment { name: "a".into(), mime: String::new(), data: "???".into() }]).is_err());
    }

    #[test]
    fn sends_both_versions() {
        let m = Mail { html: "<p>Chào An</p>".into(), ..mail("an@gmail.com") };
        let raw = build(&m, &[Attachment { name: "a.pdf".into(), mime: "application/pdf".into(), data: "aGk=".into() }]).unwrap();
        let at = |s: &str| raw.find(s).unwrap_or_else(|| panic!("thiếu {s}"));
        assert!(at("multipart/mixed") < at("multipart/alternative") && at("multipart/alternative") < at("text/plain") && at("text/plain") < at("text/html") && at("text/html") < at("application/pdf"));
        let html = raw.split("text/html").nth(1).unwrap().split("\r\n\r\n").nth(1).unwrap().split("\r\n--").next().unwrap().replace("\r\n", "");
        assert!(String::from_utf8(STANDARD.decode(html).unwrap()).unwrap().contains("<p>Chào An</p>"));
        assert!(raw.split("\r\n").all(|l| l.len() <= 120));
    }

    /// Máy chủ giả trả lần lượt từng câu trả lời; "" = đóng kết nối mà không trả lời.
    fn serve(replies: Vec<(u16, &'static str)>) -> Config {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut c = Config::google("a", "b");
        c.api = format!("http://{}", l.local_addr().unwrap());
        std::thread::spawn(move || {
            for (code, body) in replies {
                let (mut s, _) = l.accept().unwrap();
                let (mut buf, mut chunk) = (Vec::new(), [0u8; 4096]);
                loop {
                    let n = s.read(&mut chunk).unwrap();
                    buf.extend_from_slice(&chunk[..n]);
                    let t = String::from_utf8_lossy(&buf);
                    let Some((head, rest)) = t.split_once("\r\n\r\n") else { continue };
                    let want: usize = head.lines().find_map(|l| l.to_lowercase().strip_prefix("content-length: ").map(|x| x.parse().unwrap())).unwrap();
                    if rest.len() >= want {
                        break;
                    }
                }
                if code > 0 {
                    write!(s, "HTTP/1.1 {code} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
                }
            }
        });
        c
    }

    #[test]
    fn reports_each_kind_of_failure() {
        let go = |r| send(&serve(r), "t", "To: a\r\n\r\nx", &[Duration::ZERO]);
        let slow = r#"{"error":{"errors":[{"reason":"userRateLimitExceeded"}]}}"#;
        assert!(go(vec![(200, "{}")]).sent);
        assert!(go(vec![(429, slow), (200, "{}")]).sent);
        let o = go(vec![(429, slow), (403, slow)]);
        assert!(!o.sent && o.stop && !o.unsure && o.error.contains("giới hạn"));
        let o = go(vec![(400, r#"{"error":{"message":"Invalid To header"}}"#)]);
        assert!(!o.stop && !o.unsure && o.error.contains("Invalid To header"));
        assert!(go(vec![(403, r#"{"error":{"errors":[{"reason":"accessNotConfigured"}]}}"#)]).error.contains("Gmail API"));
        assert!(go(vec![(503, "")]).unsure);
        let o = go(vec![(0, "")]);
        assert!(o.unsure && o.stop && !o.sent);
        let mut c = Config::google("a", "b");
        c.api = "http://127.0.0.1:1".into();
        let o = send(&c, "t", "x", &[]);
        assert!(!o.unsure && o.stop);
    }
}
