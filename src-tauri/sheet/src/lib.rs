//! Đọc file .xls/.xlsx thành lưới ô đơn giản và ghi lưới ô ra .xlsx.
mod fill;
mod fit;
mod word;
mod word_html;
pub use fill::{fill, Page};
pub use fit::{fit, Section};
pub use word::read_word;
pub use word_html::word_html;

/// Nội dung điền vào một trang tính của mẫu.
#[derive(serde::Deserialize)]
#[serde(untagged)]
pub enum Job {
    /// Mỗi trang một trang tính giống hệt mẫu.
    Pages { sheet: String, pages: Vec<Page> },
    /// Một trang tính in vừa một trang giấy, số dòng của từng mục tự co giãn.
    Fit { sheet: String, cells: Page, sections: Vec<Section> },
}

pub fn run(template: Vec<u8>, jobs: &[Job]) -> Result<Vec<u8>, String> {
    jobs.iter().try_fold(template, |data, j| match j {
        Job::Pages { sheet, pages } => fill(&data, sheet, pages),
        Job::Fit { sheet, cells, sections } => fit(&data, sheet, cells, sections),
    })
}

use calamine::{open_workbook_auto_from_rs, Data, Reader};
use rust_xlsxwriter::{Format, Workbook};
use serde::{Deserialize, Serialize};
use std::io::Cursor;

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(untagged)]
pub enum Cell {
    Bool(bool),
    Num(f64),
    Str(String),
    Empty(()),
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct Sheet {
    pub name: String,
    pub rows: Vec<Vec<Cell>>,
}

/// Đổi số ngày kiểu Excel (mốc 1900) sang năm, tháng, ngày.
fn ymd(serial: f64) -> (i64, i64, i64) {
    let z = serial.floor() as i64 - 25_569 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m, doy - (153 * mp + 2) / 5 + 1)
}

fn convert(d: &Data) -> Cell {
    match d {
        Data::Empty | Data::Error(_) => Cell::Empty(()),
        Data::String(s) if s.is_empty() => Cell::Empty(()),
        Data::String(s) => Cell::Str(s.clone()),
        Data::Int(i) => Cell::Num(*i as f64),
        Data::Float(f) => Cell::Num(*f),
        Data::Bool(b) => Cell::Bool(*b),
        Data::DateTime(dt) => {
            let (y, m, d) = ymd(dt.as_f64());
            Cell::Str(format!("{d:02}/{m:02}/{y:04}"))
        }
        Data::DateTimeIso(s) | Data::DurationIso(s) => Cell::Str(s.clone()),
    }
}

/// Đọc trang tính đầu tiên có dữ liệu.
pub fn read(bytes: &[u8]) -> Result<Sheet, String> {
    Ok(read_all(bytes)?.swap_remove(0))
}

/// Mọi trang tính có dữ liệu, ít nhất một.
pub fn read_all(bytes: &[u8]) -> Result<Vec<Sheet>, String> {
    let mut wb = open_workbook_auto_from_rs(Cursor::new(bytes))
        .map_err(|_| "Không đọc được file. Hãy chọn file Excel .xls hoặc .xlsx.".to_string())?;
    let mut out = Vec::new();
    for name in wb.sheet_names() {
        let range = wb
            .worksheet_range(&name)
            .map_err(|e| format!("Không đọc được trang tính “{name}”: {e}"))?;
        // Tính từ ô A1 để vị trí hàng, cột không bị lệch khi file có hàng trống ở đầu.
        let Some((last_row, last_col)) = range.end() else { continue };
        let rows = (0..=last_row)
            .map(|r| {
                (0..=last_col)
                    .map(|c| range.get_value((r, c)).map_or(Cell::Empty(()), convert))
                    .collect()
            })
            .collect();
        out.push(Sheet { name, rows });
    }
    if out.is_empty() {
        return Err("File không có dữ liệu.".into());
    }
    Ok(out)
}

/// Ghi .xlsx. Kiểu dữ liệu từng ô (chữ hay số) được giữ nguyên.
pub fn write(sheet: &Sheet) -> Result<Vec<u8>, String> {
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    let run = |ws: &mut rust_xlsxwriter::Worksheet| -> Result<(), rust_xlsxwriter::XlsxError> {
        ws.set_name(&sheet.name)?;
        let bold = Format::new().set_bold();
        let wrapped = Format::new().set_bold().set_text_wrap();
        for (r, row) in sheet.rows.iter().enumerate() {
            for (c, cell) in row.iter().enumerate() {
                let (r, c) = (r as u32, c as u16);
                match cell {
                    Cell::Empty(()) => {}
                    Cell::Bool(b) => {
                        ws.write_boolean(r, c, *b)?;
                    }
                    Cell::Num(n) => {
                        ws.write_number(r, c, *n)?;
                    }
                    Cell::Str(s) if r == 0 => {
                        ws.write_string_with_format(r, c, s, if s.contains('\n') { &wrapped } else { &bold })?;
                    }
                    Cell::Str(s) => {
                        ws.write_string(r, c, s)?;
                    }
                }
            }
        }
        ws.autofit();
        Ok(())
    };
    run(ws).map_err(|e| format!("Không tạo được file Excel: {e}"))?;
    wb.save_to_buffer()
        .map_err(|e| format!("Không tạo được file Excel: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ghi_roi_doc_lai_giu_nguyen_kieu_o() {
        let s = Sheet {
            name: "Sheet1".into(),
            rows: vec![
                vec![Cell::Str("No.".into()), Cell::Str("Student ID".into()), Cell::Str("Grade".into())],
                vec![Cell::Num(1.0), Cell::Str("30200000001".into()), Cell::Num(8.5)],
                vec![Cell::Num(2.0), Cell::Str("=1+1 Đặng Ẩn".into()), Cell::Empty(())],
                vec![Cell::Num(3.0), Cell::Str("30200000003".into()), Cell::Num(0.0)],
            ],
        };
        assert_eq!(read(&write(&s).unwrap()).unwrap(), s);
    }

    #[test]
    fn doi_ngay_excel() {
        assert_eq!(ymd(25_569.0), (1970, 1, 1));
        assert_eq!(ymd(38_929.0), (2006, 7, 31));
        assert_eq!(ymd(45_351.5), (2024, 2, 29));
    }

    #[test]
    fn file_khong_phai_excel_thi_bao_loi() {
        assert!(read(b"khong phai excel").is_err());
    }
}
