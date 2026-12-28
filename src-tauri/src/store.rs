//! Lưu mỗi lớp thành một file JSON. Ghi kiểu nguyên tử và giữ bản sao lưu theo ngày.
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const KEEP_BACKUPS: usize = 30;

/// Các mẫu của trường mà ứng dụng điền vào.
#[derive(serde::Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Form {
    Logbook,
    Statement,
}

pub struct Store {
    root: PathBuf,
}

fn check_id(id: &str) -> Result<(), String> {
    let ok = !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    ok.then_some(()).ok_or_else(|| "Mã dữ liệu không hợp lệ".into())
}

fn err(what: &str) -> impl Fn(std::io::Error) -> String + '_ {
    move |e| format!("{what}: {e}")
}

/// Ghi ra file tạm rồi đổi tên, để mất điện giữa chừng không làm hỏng dữ liệu cũ.
pub fn write_atomic(path: &Path, data: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension("tmp");
    let mut f = fs::File::create(&tmp)?;
    f.write_all(data)?;
    f.sync_all()?;
    drop(f);
    replace(&tmp, path)
}

/// Trên Windows, phần mềm diệt virus có thể giữ file trong chốc lát nên phải thử lại.
fn replace(from: &Path, to: &Path) -> std::io::Result<()> {
    for _ in 0..if cfg!(windows) { 10 } else { 0 } {
        match fs::rename(from, to) {
            Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => std::thread::sleep(std::time::Duration::from_millis(50)),
            done => return done,
        }
    }
    fs::rename(from, to)
}

fn day_number() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() / 86_400)
}

impl Store {
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }

    fn classes(&self) -> PathBuf {
        self.root.join("classes")
    }

    fn file(&self, id: &str) -> Result<PathBuf, String> {
        check_id(id)?;
        Ok(self.classes().join(format!("{id}.json")))
    }

    pub fn load_all(&self) -> Result<Vec<String>, String> {
        let dir = self.classes();
        fs::create_dir_all(&dir).map_err(err("Không tạo được thư mục dữ liệu"))?;
        let mut out = Vec::new();
        for e in fs::read_dir(&dir).map_err(err("Không đọc được dữ liệu"))? {
            let p = e.map_err(err("Không đọc được dữ liệu"))?.path();
            if p.extension().is_some_and(|x| x == "json") {
                let name = p.file_name().unwrap_or_default().to_string_lossy().into_owned();
                out.push(fs::read_to_string(&p).map_err(|e| format!("Không đọc được {name}: {e}"))?);
            }
        }
        Ok(out)
    }

    pub fn save(&self, id: &str, json: &str) -> Result<(), String> {
        let path = self.file(id)?;
        fs::create_dir_all(self.classes()).map_err(err("Không tạo được thư mục dữ liệu"))?;
        self.backup(id, &path)?;
        write_atomic(&path, json.as_bytes()).map_err(err("Không lưu được dữ liệu"))
    }

    /// Lần lưu đầu tiên trong ngày: chép bản đang có sang thư mục sao lưu.
    fn backup(&self, id: &str, path: &Path) -> Result<(), String> {
        if !path.exists() {
            return Ok(());
        }
        let dir = self.root.join("backups").join(id);
        let target = dir.join(format!("{:08}.json", day_number()));
        if target.exists() {
            return Ok(());
        }
        fs::create_dir_all(&dir).map_err(err("Không tạo được thư mục sao lưu"))?;
        fs::copy(path, &target).map_err(err("Không sao lưu được"))?;
        let mut old = self.backup_files(id)?;
        old.sort();
        for p in old.iter().take(old.len().saturating_sub(KEEP_BACKUPS)) {
            let _ = fs::remove_file(p);
        }
        Ok(())
    }

    fn backup_files(&self, id: &str) -> Result<Vec<PathBuf>, String> {
        let dir = self.root.join("backups").join(id);
        if !dir.exists() {
            return Ok(vec![]);
        }
        Ok(fs::read_dir(dir)
            .map_err(err("Không đọc được bản sao lưu"))?
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.extension().is_some_and(|x| x == "json"))
            .collect())
    }

    /// Danh sách bản sao lưu, mới nhất trước: (ngày tính từ 1970, nội dung).
    pub fn backups(&self, id: &str) -> Result<Vec<(u64, String)>, String> {
        check_id(id)?;
        let mut out = Vec::new();
        for p in self.backup_files(id)? {
            let day = p.file_stem().and_then(|s| s.to_str()).and_then(|s| s.parse::<u64>().ok());
            if let (Some(day), Ok(text)) = (day, fs::read_to_string(&p)) {
                out.push((day, text));
            }
        }
        out.sort_by(|a, b| b.0.cmp(&a.0));
        Ok(out)
    }

    fn template_path(&self, form: Form) -> PathBuf {
        self.root.join(match form {
            Form::Logbook => "so-dau-bai.xlsx",
            Form::Statement => "phieu-ke.xlsx",
        })
    }

    /// Mẫu do người dùng tải lên, nếu có.
    pub fn template(&self, form: Form) -> Result<Option<Vec<u8>>, String> {
        let p = self.template_path(form);
        if !p.exists() {
            return Ok(None);
        }
        fs::read(p).map(Some).map_err(err("Không đọc được mẫu đã tải lên"))
    }

    /// None = quay về mẫu có sẵn trong ứng dụng.
    pub fn set_template(&self, form: Form, data: Option<&[u8]>) -> Result<(), String> {
        let p = self.template_path(form);
        match data {
            Some(d) => {
                fs::create_dir_all(&self.root).map_err(err("Không lưu được mẫu"))?;
                write_atomic(&p, d).map_err(err("Không lưu được mẫu"))
            }
            None if p.exists() => fs::remove_file(p).map_err(err("Không bỏ được mẫu")),
            None => Ok(()),
        }
    }

    pub fn profile(&self) -> Result<String, String> {
        let p = self.root.join("profile.json");
        if !p.exists() {
            return Ok("{}".into());
        }
        fs::read_to_string(p).map_err(err("Không đọc được thông tin giảng viên"))
    }

    pub fn set_profile(&self, json: &str) -> Result<(), String> {
        fs::create_dir_all(&self.root).map_err(err("Không lưu được thông tin giảng viên"))?;
        write_atomic(&self.root.join("profile.json"), json.as_bytes()).map_err(err("Không lưu được thông tin giảng viên"))
    }

    /// Thông tin đồng bộ của từng lớp.
    pub fn links(&self) -> Result<Vec<String>, String> {
        let dir = self.root.join("sync");
        if !dir.exists() {
            return Ok(vec![]);
        }
        let files = fs::read_dir(dir).map_err(err("Không đọc được thông tin đồng bộ"))?;
        Ok(files.filter_map(|e| e.ok().map(|e| e.path())).filter(|p| p.extension().is_some_and(|x| x == "json")).filter_map(|p| fs::read_to_string(p).ok()).collect())
    }

    pub fn set_link(&self, id: &str, json: &str) -> Result<(), String> {
        check_id(id)?;
        let dir = self.root.join("sync");
        fs::create_dir_all(&dir).map_err(err("Không lưu được thông tin đồng bộ"))?;
        write_atomic(&dir.join(format!("{id}.json")), json.as_bytes()).map_err(err("Không lưu được thông tin đồng bộ"))
    }

    /// Phiên đăng nhập Google. File chỉ tài khoản đang dùng máy đọc được.
    pub fn google(&self) -> Result<Option<String>, String> {
        let p = self.root.join("google.json");
        if !p.exists() {
            return Ok(None);
        }
        fs::read_to_string(p).map(Some).map_err(err("Không đọc được phiên đăng nhập"))
    }

    pub fn set_google(&self, json: Option<&str>) -> Result<(), String> {
        let p = self.root.join("google.json");
        let fail = err("Không lưu được phiên đăng nhập");
        let Some(json) = json else {
            return if p.exists() { fs::remove_file(p).map_err(fail) } else { Ok(()) };
        };
        fs::create_dir_all(&self.root).map_err(&fail)?;
        let tmp = self.root.join("google.tmp");
        let _ = fs::remove_file(&tmp);
        let mut o = fs::OpenOptions::new();
        o.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
        let mut f = o.open(&tmp).map_err(&fail)?;
        f.write_all(json.as_bytes()).and_then(|_| f.sync_all()).map_err(&fail)?;
        drop(f);
        replace(&tmp, &p).map_err(&fail)
    }

    /// Không xoá hẳn: chuyển sang thư mục "deleted".
    pub fn delete(&self, id: &str) -> Result<(), String> {
        let path = self.file(id)?;
        let dir = self.root.join("deleted");
        fs::create_dir_all(&dir).map_err(err("Không xoá được lớp"))?;
        fs::rename(path, dir.join(format!("{id}.json"))).map_err(err("Không xoá được lớp"))
    }
}

/// Tên file chưa tồn tại trong thư mục: "a.xlsx", "a (1).xlsx"...
pub fn free_path(dir: &Path, name: &str) -> PathBuf {
    let clean: String = name.chars().map(|c| if "/\\:*?\"<>|".contains(c) { '_' } else { c }).collect();
    let p = Path::new(&clean);
    let stem = p.file_stem().unwrap_or_default().to_string_lossy();
    let ext = p.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    let mut path = dir.join(&clean);
    let mut i = 1;
    while path.exists() {
        path = dir.join(format!("{stem} ({i}){ext}"));
        i += 1;
    }
    path
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("qllh-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn luu_doc_sao_luu_xoa() {
        let s = Store::new(tmp("store"));
        s.save("a-1", "{\"v\":1}").unwrap();
        assert!(s.backups("a-1").unwrap().is_empty());
        s.save("a-1", "{\"v\":2}").unwrap();
        s.save("a-1", "{\"v\":3}").unwrap();
        assert_eq!(s.load_all().unwrap(), vec!["{\"v\":3}"]);
        let b = s.backups("a-1").unwrap();
        assert_eq!(b.len(), 1);
        assert_eq!(b[0].1, "{\"v\":1}");
        s.delete("a-1").unwrap();
        assert!(s.load_all().unwrap().is_empty());
        assert!(s.root.join("deleted/a-1.json").exists());
    }

    #[test]
    fn mau_va_thong_tin_giang_vien() {
        let s = Store::new(tmp("tpl"));
        assert_eq!(s.template(Form::Logbook).unwrap(), None);
        s.set_template(Form::Logbook, Some(b"abc")).unwrap();
        assert_eq!(s.template(Form::Logbook).unwrap(), Some(b"abc".to_vec()));
        s.set_template(Form::Logbook, None).unwrap();
        s.set_template(Form::Logbook, None).unwrap();
        assert_eq!(s.template(Form::Logbook).unwrap(), None);
        s.set_template(Form::Statement, Some(b"k")).unwrap();
        assert_eq!(s.template(Form::Logbook).unwrap(), None);
        assert_eq!(s.profile().unwrap(), "{}");
        s.set_profile("{\"a\":1}").unwrap();
        assert_eq!(s.profile().unwrap(), "{\"a\":1}");
    }

    #[test]
    fn phien_google_va_dong_bo() {
        let s = Store::new(tmp("google"));
        assert_eq!(s.google().unwrap(), None);
        s.set_google(Some("{}")).unwrap();
        s.set_google(Some("{\"a\":1}")).unwrap();
        assert_eq!(s.google().unwrap().unwrap(), "{\"a\":1}");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(s.root.join("google.json")).unwrap().permissions().mode() & 0o777, 0o600);
        }
        s.set_google(None).unwrap();
        s.set_google(None).unwrap();
        assert_eq!(s.google().unwrap(), None);
        assert!(s.links().unwrap().is_empty());
        s.set_link("a", "1").unwrap();
        assert_eq!(s.links().unwrap(), vec!["1"]);
        assert!(s.set_link("../a", "1").is_err());
    }

    #[test]
    fn chan_duong_dan_la() {
        let s = Store::new(tmp("id"));
        assert!(s.save("../x", "{}").is_err());
        assert!(s.save("", "{}").is_err());
    }

    #[test]
    fn khong_ghi_de_file_cu() {
        let d = tmp("free");
        assert_eq!(free_path(&d, "a.xlsx"), d.join("a.xlsx"));
        fs::write(d.join("a.xlsx"), "").unwrap();
        assert_eq!(free_path(&d, "a.xlsx"), d.join("a (1).xlsx"));
        assert_eq!(free_path(&d, "../b.xlsx"), d.join(".._b.xlsx"));
    }
}
