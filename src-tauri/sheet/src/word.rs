//! Lấy chữ trong file Word (.doc đời 97 trở lên và .docx), không cần cài Word.
use quick_xml::events::Event;
use quick_xml::Reader;
use std::io::{Cursor, Read};

/// Phần tử đánh dấu hết một ô của bảng, xen giữa các đoạn văn.
const CELL: &str = "\u{7}";
pub(crate) const BAD: &str = "Không đọc được file Word. Hãy mở bằng Word, lưu lại thành .docx rồi thử lại.";
/// Đề cương chỉ vài chục trang; giới hạn để file hỏng hay cố ý nén quá lớn không làm đầy bộ nhớ.
const MAX: u64 = 64 << 20;

/// Các đoạn văn theo thứ tự trong file; sau đoạn cuối của mỗi ô bảng có một phần tử "\u{7}".
pub fn read_word(bytes: &[u8]) -> Result<Vec<String>, String> {
    if bytes.starts_with(b"PK") {
        return docx(bytes);
    }
    if bytes.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) {
        return doc(bytes);
    }
    Err(if bytes.starts_with(b"%PDF") {
        "Đây là file PDF. Hãy dùng đề cương dạng Word (.doc hoặc .docx).".into()
    } else {
        BAD.into()
    })
}

pub(crate) fn xml_part(bytes: &[u8], name: &str) -> Result<String, String> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| BAD)?;
    let mut xml = String::new();
    zip.by_name(name).map_err(|_| BAD)?.take(MAX).read_to_string(&mut xml).map_err(|_| BAD)?;
    Ok(xml)
}

fn docx(bytes: &[u8]) -> Result<Vec<String>, String> {
    let xml = xml_part(bytes, "word/document.xml")?;
    let mut r = Reader::from_str(&xml);
    let (mut out, mut line) = (Vec::new(), String::new());
    let mut in_text = false;
    let mut skip = 0;
    loop {
        match r.read_event().map_err(|_| BAD)? {
            Event::Eof => break,
            Event::Start(e) => match e.local_name().as_ref() {
                // Bản dự phòng của hình vẽ lặp lại đúng phần chữ đã có.
                b"Fallback" => skip += 1,
                b"t" => in_text = true,
                _ => {}
            },
            Event::End(e) => match e.local_name().as_ref() {
                b"Fallback" => skip -= 1,
                b"t" => in_text = false,
                b"p" if skip == 0 => out.push(std::mem::take(&mut line)),
                b"tc" if skip == 0 => out.push(CELL.into()),
                _ => {}
            },
            Event::Empty(e) if skip == 0 => match e.local_name().as_ref() {
                b"tab" => line.push(' '),
                b"br" | b"cr" => out.push(std::mem::take(&mut line)),
                b"noBreakHyphen" => line.push('-'),
                b"p" => out.push(String::new()),
                _ => {}
            },
            Event::Text(t) if in_text && skip == 0 => line.push_str(&t.unescape().map_err(|_| BAD)?),
            _ => {}
        }
    }
    Ok(out)
}

pub(crate) fn u16_at(b: &[u8], i: usize) -> Option<u16> {
    Some(u16::from_le_bytes(b.get(i..i.checked_add(2)?)?.try_into().ok()?))
}
pub(crate) fn u32_at(b: &[u8], i: usize) -> Option<usize> {
    Some(u32::from_le_bytes(b.get(i..i.checked_add(4)?)?.try_into().ok()?) as usize)
}

/// Bảng mã Windows-1252 cho các byte 0x80..0x9F.
const CP1252: [char; 32] = [
    '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž', '\u{8f}', '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ',
    '\u{9d}', 'ž', 'Ÿ',
];

/// Thân văn bản và bảng thuộc tính của file .doc.
pub(crate) fn streams(bytes: &[u8]) -> Result<(Vec<u8>, Vec<u8>), String> {
    let mut ole = cfb::CompoundFile::open(Cursor::new(bytes)).map_err(|_| BAD)?;
    let mut stream = |name: &str| -> Result<Vec<u8>, String> {
        let mut v = Vec::new();
        ole.open_stream(name).map_err(|_| BAD)?.take(MAX).read_to_end(&mut v).map_err(|_| BAD)?;
        Ok(v)
    };
    let main = stream("/WordDocument")?;
    let flags = u16_at(&main, 0x0A).ok_or(BAD)?;
    if u16_at(&main, 0) != Some(0xA5EC) {
        return Err(BAD.into());
    }
    if flags & 0x0100 != 0 {
        return Err("File Word có đặt mật khẩu. Hãy bỏ mật khẩu rồi thử lại.".into());
    }
    let table = stream(if flags & 0x0200 != 0 { "/1Table" } else { "/0Table" })?;
    Ok((main, table))
}

fn doc(bytes: &[u8]) -> Result<Vec<String>, String> {
    let (main, table) = streams(bytes)?;
    let units: Vec<u16> = pieces(&main, &table).ok_or(BAD)?.into_iter().map(|x| x.0).collect();
    Ok(split(&String::from_utf16_lossy(&units)))
}

/// Ghép hai nửa của ký tự nằm ngoài bảng mã cơ bản.
pub(crate) fn char_name(high: Option<u16>, u: u16) -> char {
    char::decode_utf16(high.into_iter().chain([u])).last().and_then(Result::ok).unwrap_or('\u{fffd}')
}

/// Ghép chữ từ bảng các mảnh (piece table), chỉ phần thân văn bản. Kèm vị trí byte trong file để tra định dạng.
pub(crate) fn pieces(main: &[u8], table: &[u8]) -> Option<Vec<(u16, usize)>> {
    let length = u32_at(main, 0x4C)?;
    let start = u32_at(main, 0x01A2)?;
    let clx = table.get(start..start.checked_add(u32_at(main, 0x01A6)?)?)?;
    let mut at = 0;
    while *clx.get(at)? == 1 {
        at += 3 + u16_at(clx, at + 1)? as usize;
    }
    if *clx.get(at)? != 2 {
        return None;
    }
    let size = u32_at(clx, at + 1)?;
    let plc = clx.get(at + 5..(at + 5).checked_add(size)?)?;
    let n = size.checked_sub(4)? / 12;
    let mut out = Vec::new();
    for i in 0..n {
        let (from, to) = (u32_at(plc, i * 4)?, u32_at(plc, i * 4 + 4)?.min(length));
        if from >= to {
            continue;
        }
        let fc = u32_at(plc, (n + 1) * 4 + i * 8 + 2)?;
        let count = to - from;
        if fc & 0x4000_0000 != 0 {
            let p = (fc & 0x3FFF_FFFF) / 2;
            out.extend(main.get(p..p.checked_add(count)?)?.iter().enumerate().map(|(k, &b)| {
                let u = if let 0x80..=0x9F = b { CP1252[b as usize - 0x80] as u16 } else { u16::from(b) };
                (u, p + k)
            }));
        } else {
            let p = fc & 0x3FFF_FFFF;
            out.extend(main.get(p..p.checked_add(count.checked_mul(2)?)?)?.chunks_exact(2).enumerate().map(|(k, x)| (u16::from_le_bytes([x[0], x[1]]), p + k * 2)));
        }
    }
    Some(out)
}

fn split(s: &str) -> Vec<String> {
    let (mut out, mut line) = (Vec::new(), String::new());
    // Mã trường (mục lục, đường dẫn…) nằm giữa 0x13 và 0x14, chỉ lấy phần kết quả hiện ra.
    let mut code = Vec::new();
    for ch in s.chars() {
        match ch {
            '\u{13}' => code.push(true),
            '\u{14}' => {
                if let Some(x) = code.last_mut() {
                    *x = false;
                }
            }
            '\u{15}' => {
                code.pop();
            }
            _ if code.contains(&true) => {}
            '\r' | '\u{b}' | '\u{c}' => out.push(std::mem::take(&mut line)),
            '\u{7}' => {
                out.push(std::mem::take(&mut line));
                out.push(CELL.into());
            }
            '\t' | '\u{a0}' => line.push(' '),
            '\u{1e}' => line.push('-'),
            c if c < ' ' || c == '\u{1f}' => {}
            c => line.push(c),
        }
    }
    out.push(line);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const DOC: &[u8] = include_bytes!("../../../tests/de-cuong-mau.doc");
    const DOCX: &[u8] = include_bytes!("../../../tests/de-cuong-mau.docx");

    fn words(x: &[String]) -> Vec<&str> {
        x.iter().map(|s| s.trim()).filter(|s| !s.is_empty() && *s != CELL).collect()
    }

    #[test]
    fn hai_dinh_dang_cho_cung_noi_dung() {
        let (a, b) = (read_word(DOC).unwrap(), read_word(DOCX).unwrap());
        assert_eq!(words(&a), words(&b));
        assert!(words(&a).contains(&"NỘI DUNG ĐỀ MỤC & THỜI KHÓA"));
        assert!(b.iter().filter(|x| *x == CELL).count() > 20);
    }

    #[test]
    fn file_hong_thi_bao_loi_chu_khong_dung_chuong_trinh() {
        for bad in [&b""[..], b"abc", b"PK\x03\x04", b"%PDF-1.7", &DOC[..600], &DOCX[..900]] {
            assert!(read_word(bad).is_err());
        }
        // Làm hỏng từng quãng: được phép đọc sai chữ, không được phép dừng đột ngột.
        for i in (0..DOC.len()).step_by(37) {
            let mut x = DOC.to_vec();
            x[i] ^= 0xFF;
            let _ = read_word(&x);
        }
    }

    #[test]
    fn bo_ma_truong_va_ky_tu_dieu_khien() {
        assert_eq!(split("A\u{13} HYPERLINK x\u{14}b\u{15}c\r1\u{7}2\u{a0}3\u{7}\u{7}"), ["Abc", "1", CELL, "2 3", CELL, "", CELL, ""]);
    }
}
