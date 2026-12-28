//! Công cụ dòng lệnh dùng khi phát triển: `sheet read < file.xls`, `sheet write < sheet.json`,
//! `sheet fill mẫu.xlsx < [{"sheet":…,"pages":[…]}]`.
use std::io::{Read, Write};

fn main() -> Result<(), String> {
    let mut input = Vec::new();
    std::io::stdin().read_to_end(&mut input).map_err(|e| e.to_string())?;
    let out = match std::env::args().nth(1).as_deref() {
        Some("read") => serde_json::to_vec(&sheet::read(&input)?).map_err(|e| e.to_string())?,
        Some("read-all") => serde_json::to_vec(&sheet::read_all(&input)?).map_err(|e| e.to_string())?,
        Some("write") => sheet::write(&serde_json::from_slice(&input).map_err(|e| e.to_string())?)?,
        Some("fill") => {
            #[derive(serde::Deserialize)]
            struct Job {
                sheet: String,
                pages: Vec<sheet::Page>,
            }
            let path = std::env::args().nth(2).ok_or("thiếu file mẫu")?;
            let jobs: Vec<Job> = serde_json::from_slice(&input).map_err(|e| e.to_string())?;
            jobs.iter().try_fold(std::fs::read(path).map_err(|e| e.to_string())?, |data, j| sheet::fill(&data, &j.sheet, &j.pages))?
        }
        _ => return Err("dùng: sheet read|write".into()),
    };
    std::io::stdout().write_all(&out).map_err(|e| e.to_string())
}
