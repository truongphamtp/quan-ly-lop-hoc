//! Công cụ dòng lệnh dùng khi phát triển: `sheet read < file.xls`, `sheet write < sheet.json`.
use std::io::{Read, Write};

fn main() -> Result<(), String> {
    let mut input = Vec::new();
    std::io::stdin().read_to_end(&mut input).map_err(|e| e.to_string())?;
    let out = match std::env::args().nth(1).as_deref() {
        Some("read") => serde_json::to_vec(&sheet::read(&input)?).map_err(|e| e.to_string())?,
        Some("write") => sheet::write(&serde_json::from_slice(&input).map_err(|e| e.to_string())?)?,
        _ => return Err("dùng: sheet read|write".into()),
    };
    std::io::stdout().write_all(&out).map_err(|e| e.to_string())
}
