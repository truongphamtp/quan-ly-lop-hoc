//! Công cụ dòng lệnh dùng khi phát triển: `sheet read < file.xls`, `sheet write < sheet.json`,
//! `sheet fill mẫu.xlsx < [{"sheet":…,"pages":[…]}]`.
use std::io::{Read, Write};

fn main() -> Result<(), String> {
    let mut input = Vec::new();
    std::io::stdin().read_to_end(&mut input).map_err(|e| e.to_string())?;
    let out = match std::env::args().nth(1).as_deref() {
        Some("read") => serde_json::to_vec(&sheet::read(&input)?).map_err(|e| e.to_string())?,
        Some("read-all") => serde_json::to_vec(&sheet::read_all(&input)?).map_err(|e| e.to_string())?,
        Some("word") => serde_json::to_vec(&sheet::read_word(&input)?).map_err(|e| e.to_string())?,
        Some("word-html") => sheet::word_html(&input)?.into_bytes(),
        Some("write") => sheet::write(&serde_json::from_slice(&input).map_err(|e| e.to_string())?)?,
        Some("fill") => {
            let path = std::env::args().nth(2).ok_or("thiếu file mẫu")?;
            let jobs: Vec<sheet::Job> = serde_json::from_slice(&input).map_err(|e| e.to_string())?;
            sheet::run(std::fs::read(path).map_err(|e| e.to_string())?, &jobs)?
        }
        _ => return Err("dùng: sheet read|write".into()),
    };
    std::io::stdout().write_all(&out).map_err(|e| e.to_string())
}
