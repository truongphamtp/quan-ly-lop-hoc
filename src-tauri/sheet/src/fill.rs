//! Điền chữ vào một file .xlsx có sẵn mà giữ nguyên mọi thứ khác: chỉ nội dung các ô được chỉ định thay đổi.
//! Trang thứ hai trở đi là bản sao y hệt của trang tính mẫu, nằm trong cùng file.
use quick_xml::events::{BytesEnd, BytesStart, BytesText, Event};
use quick_xml::{Reader, Writer};
use std::collections::BTreeMap;
use std::io::{Cursor, Read, Write};
use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

/// Nội dung một ô. `Run` dùng khi cần cỡ chữ khác với định dạng của ô mà không sửa định dạng đó.
#[derive(serde::Deserialize, Debug, Clone)]
#[serde(untagged)]
pub enum Value {
    Num(f64),
    /// Số hiển thị theo định dạng của một ô khác trong mẫu, dùng cho ngày.
    Like { number: f64, like: String },
    Text(String),
    Run { text: String, font: String, size: u32 },
    /// Công thức kèm kết quả, để ứng dụng xem file không tự tính vẫn hiện số.
    Formula { formula: String, number: f64 },
}

/// Các ô cần điền của một trang: "J5" → nội dung.
pub type Page = BTreeMap<String, Value>;
/// Định dạng của các ô được dùng làm mẫu.
type Styles = BTreeMap<String, String>;
pub type Parts = Vec<(String, Vec<u8>)>;

pub fn bad(e: impl std::fmt::Display) -> String {
    format!("File mẫu không đúng chuẩn .xlsx: {e}")
}

/// "AB12" → (cột 28, hàng 12).
pub fn split_ref(r: &str) -> Option<(u32, u32)> {
    let letters = r.chars().take_while(char::is_ascii_uppercase).count();
    let row = r[letters..].parse().ok()?;
    let col = r[..letters].bytes().fold(0, |n, b| n * 26 + u32::from(b - b'A') + 1);
    (col > 0).then_some((col, row))
}

pub fn attr(e: &BytesStart, name: &str) -> Option<String> {
    value(&e.try_get_attribute(name).ok()??).ok()
}

pub fn value(a: &quick_xml::events::attributes::Attribute) -> Result<String, String> {
    let raw = std::str::from_utf8(&a.value).map_err(bad)?;
    quick_xml::escape::unescape(raw).map(|v| v.into_owned()).map_err(bad)
}

fn write_cell(w: &mut Writer<Vec<u8>>, r: &str, style: Option<&str>, value: &Value, styles: &Styles) -> Result<(), String> {
    let number = |w: &mut Writer<Vec<u8>>, style: Option<&str>, n: f64, formula: Option<&str>| {
        let mut c = BytesStart::new("c");
        c.push_attribute(("r", r));
        if let Some(s) = style {
            c.push_attribute(("s", s));
        }
        w.write_event(Event::Start(c)).map_err(bad)?;
        if let Some(f) = formula {
            for e in [Event::Start(BytesStart::new("f")), Event::Text(BytesText::new(f)), Event::End(BytesEnd::new("f"))] {
                w.write_event(e).map_err(bad)?;
            }
        }
        for e in [Event::Start(BytesStart::new("v")), Event::Text(BytesText::new(&n.to_string())), Event::End(BytesEnd::new("v")), Event::End(BytesEnd::new("c"))] {
            w.write_event(e).map_err(bad)?;
        }
        Ok(())
    };
    let (text, run) = match value {
        Value::Num(n) => return number(w, style, *n, None),
        Value::Like { number: n, like } => return number(w, styles.get(like).map(String::as_str).or(style), *n, None),
        Value::Formula { formula, number: n } => return number(w, style, *n, Some(formula)),
        Value::Text(t) => (t, None),
        Value::Run { text, font, size } => (text, Some((font, size.to_string()))),
    };
    let mut c = BytesStart::new("c");
    c.push_attribute(("r", r));
    if let Some(s) = style {
        c.push_attribute(("s", s));
    }
    if text.is_empty() {
        return w.write_event(Event::Empty(c)).map_err(bad);
    }
    c.push_attribute(("t", "inlineStr"));
    let mut t = BytesStart::new("t");
    t.push_attribute(("xml:space", "preserve"));
    let mut events = vec![Event::Start(c), Event::Start(BytesStart::new("is"))];
    if let Some((font, size)) = &run {
        events.push(Event::Start(BytesStart::new("r")));
        events.push(Event::Start(BytesStart::new("rPr")));
        // charset 2: font ký hiệu như Wingdings.
        for (tag, val) in [("rFont", font.as_str()), ("charset", "2"), ("sz", size.as_str())] {
            events.push(Event::Empty(BytesStart::new(tag).with_attributes([("val", val)])));
        }
        events.push(Event::End(BytesEnd::new("rPr")));
    }
    events.extend([Event::Start(t), Event::Text(BytesText::new(text)), Event::End(BytesEnd::new("t"))]);
    if run.is_some() {
        events.push(Event::End(BytesEnd::new("r")));
    }
    events.extend([Event::End(BytesEnd::new("is")), Event::End(BytesEnd::new("c"))]);
    for e in events {
        w.write_event(e).map_err(bad)?;
    }
    Ok(())
}

pub fn patch_sheet(xml: &[u8], page: &Page, is_copy: bool) -> Result<Vec<u8>, String> {
    let mut rows: BTreeMap<u32, BTreeMap<u32, (&str, &Value)>> = BTreeMap::new();
    for (r, text) in page {
        let (col, row) = split_ref(r).ok_or_else(|| format!("Tên ô không hợp lệ: {r}"))?;
        rows.entry(row).or_default().insert(col, (r, text));
    }
    let likes: Vec<&String> = page.values().filter_map(|v| if let Value::Like { like, .. } = v { Some(like) } else { None }).collect();
    let mut styles = Styles::new();
    if !likes.is_empty() {
        for c in elements(std::str::from_utf8(xml).map_err(bad)?, "c")? {
            if let (Some(r), Some(s)) = (c.get("r"), c.get("s")) {
                if likes.contains(&r) {
                    styles.insert(r.clone(), s.clone());
                }
            }
        }
    }
    let mut reader = Reader::from_reader(xml);
    let mut w = Writer::new(Vec::with_capacity(xml.len() + 4096));
    let mut pending = BTreeMap::new();
    // Ô chèn mới theo định dạng chung của hàng, giống khi gõ trực tiếp trong Excel.
    let mut row_style = None;
    loop {
        let event = reader.read_event().map_err(bad)?;
        match event {
            Event::Eof => break,
            Event::Start(e) if e.name().as_ref() == b"row" => {
                let n = attr(&e, "r").and_then(|r| r.parse().ok()).unwrap_or(0);
                pending = rows.remove(&n).unwrap_or_default();
                row_style = attr(&e, "s");
                w.write_event(Event::Start(e)).map_err(bad)?;
            }
            Event::Empty(e) if e.name().as_ref() == b"row" => {
                let n = attr(&e, "r").and_then(|r| r.parse().ok()).unwrap_or(0);
                match rows.remove(&n) {
                    None => w.write_event(Event::Empty(e)).map_err(bad)?,
                    Some(cells) => {
                        let style = attr(&e, "s");
                        w.write_event(Event::Start(e)).map_err(bad)?;
                        for (r, t) in cells.values() {
                            write_cell(&mut w, r, style.as_deref(), t, &styles)?;
                        }
                        w.write_event(Event::End(BytesEnd::new("row"))).map_err(bad)?;
                    }
                }
            }
            Event::End(e) if e.name().as_ref() == b"row" => {
                for (r, t) in std::mem::take(&mut pending).values() {
                    write_cell(&mut w, r, row_style.as_deref(), t, &styles)?;
                }
                w.write_event(Event::End(e)).map_err(bad)?;
            }
            Event::Start(ref e) | Event::Empty(ref e) if e.name().as_ref() == b"c" => {
                let col = attr(e, "r").and_then(|r| split_ref(&r)).map_or(0, |x| x.0);
                // Ô chưa có trong mẫu phải được chèn đúng thứ tự cột.
                while pending.first_key_value().is_some_and(|(c, _)| *c < col) {
                    let (_, (r, t)) = pending.pop_first().unwrap();
                    write_cell(&mut w, r, row_style.as_deref(), t, &styles)?;
                }
                match pending.remove(&col) {
                    None => w.write_event(event).map_err(bad)?,
                    Some((r, t)) => {
                        write_cell(&mut w, r, attr(e, "s").as_deref(), t, &styles)?;
                        if let Event::Start(ref e) = event {
                            reader.read_to_end(e.name()).map_err(bad)?;
                        }
                    }
                }
            }
            // Chỉ một trang tính được ở trạng thái đang chọn, nếu không Excel sửa cùng lúc mọi trang.
            Event::Start(ref e) | Event::Empty(ref e) if is_copy && e.name().as_ref() == b"sheetView" => {
                let mut v = BytesStart::new("sheetView");
                v.extend_attributes(e.attributes().flatten().filter(|a| a.key.as_ref() != b"tabSelected"));
                let next = if matches!(event, Event::Start(_)) { Event::Start(v) } else { Event::Empty(v) };
                w.write_event(next).map_err(bad)?;
            }
            e => w.write_event(e).map_err(bad)?,
        }
    }
    match rows.keys().next() {
        Some(r) => Err(format!("File mẫu không có hàng {r}.")),
        None => Ok(w.into_inner()),
    }
}

fn find<'a>(parts: &'a Parts, name: &str) -> Result<&'a [u8], String> {
    parts.iter().find(|p| p.0 == name).map(|p| p.1.as_slice()).ok_or_else(|| bad(format!("thiếu {name}")))
}

pub fn find_text(parts: &Parts, name: &str) -> Result<String, String> {
    String::from_utf8(find(parts, name)?.to_vec()).map_err(bad)
}

pub fn put(parts: &mut Parts, name: &str, data: Vec<u8>) {
    match parts.iter_mut().find(|p| p.0 == name) {
        Some(p) => p.1 = data,
        None => parts.push((name.into(), data)),
    }
}

/// Các phần tử tên `tag` cùng thuộc tính.
pub fn elements(xml: &str, tag: &str) -> Result<Vec<BTreeMap<String, String>>, String> {
    let mut reader = Reader::from_str(xml);
    let mut out = Vec::new();
    loop {
        match reader.read_event().map_err(bad)? {
            Event::Eof => return Ok(out),
            Event::Start(e) | Event::Empty(e) if e.name().as_ref() == tag.as_bytes() => {
                let mut m = BTreeMap::new();
                for a in e.attributes().flatten() {
                    let v = value(&a)?;
                    m.insert(String::from_utf8_lossy(a.key.as_ref()).into_owned(), v);
                }
                out.push(m);
            }
            _ => {}
        }
    }
}

fn insert_before(xml: &str, marker: &str, new: &str) -> Result<String, String> {
    let i = xml.rfind(marker).ok_or_else(|| bad(format!("thiếu {marker}")))?;
    Ok(format!("{}{new}{}", &xml[..i], &xml[i..]))
}

/// Đường dẫn trong file zip của một liên kết, tính từ thư mục chứa phần gốc.
fn resolve(dir: &str, target: &str) -> String {
    if let Some(abs) = target.strip_prefix('/') {
        return abs.into();
    }
    let mut p: Vec<&str> = dir.split('/').filter(|s| !s.is_empty()).collect();
    for s in target.split('/') {
        match s {
            ".." => drop(p.pop()),
            "." | "" => {}
            s => p.push(s),
        }
    }
    p.join("/")
}

fn rels_name(part: &str) -> String {
    let (dir, file) = part.rsplit_once('/').unwrap_or(("", part));
    format!("{dir}/_rels/{file}.rels")
}

/// Tên chưa dùng cho bản sao của một phần: "sheet1.xml" → "sheet1_p2.xml".
fn copy_name(parts: &Parts, part: &str, page: usize) -> String {
    let (stem, ext) = part.rsplit_once('.').unwrap_or((part, "xml"));
    let mut name = format!("{stem}_p{page}.{ext}");
    while parts.iter().any(|p| p.0 == name) {
        name = name.replacen("_p", "_pp", 1);
    }
    name
}

fn copy_content_type(parts: &mut Parts, from: &str, to: &str) -> Result<(), String> {
    const TYPES: &str = "[Content_Types].xml";
    let xml = find_text(parts, TYPES)?;
    let from = format!("/{from}");
    let kind = elements(&xml, "Override")?.into_iter().find(|o| o.get("PartName") == Some(&from));
    if let Some(kind) = kind.and_then(|o| o.get("ContentType").cloned()) {
        let new = format!(r#"<Override PartName="/{to}" ContentType="{kind}"/>"#);
        let xml = insert_before(&xml, "</Types>", &new)?;
        put(parts, TYPES, xml.into_bytes());
    }
    Ok(())
}

/// Chép các phần gắn riêng với trang tính (thiết lập máy in, hình vẽ), vì hai trang không được dùng chung.
fn copy_rels(parts: &mut Parts, from: &str, to: &str, page: usize) -> Result<(), String> {
    let Ok(mut rels) = find_text(parts, &rels_name(from)) else { return Ok(()) };
    let dir = from.rsplit_once('/').map_or("", |x| x.0);
    for r in elements(&rels, "Relationship")? {
        let Some(target) = r.get("Target") else { continue };
        if r.get("TargetMode").is_some_and(|m| m == "External") {
            continue;
        }
        let old = resolve(dir, target);
        let Ok(data) = find(parts, &old).map(<[u8]>::to_vec) else { continue };
        let new = copy_name(parts, &old, page);
        put(parts, &new, data);
        if let Ok(sub) = find(parts, &rels_name(&old)).map(<[u8]>::to_vec) {
            put(parts, &rels_name(&new), sub);
        }
        copy_content_type(parts, &old, &new)?;
        rels = rels.replace(&format!("Target=\"{target}\""), &format!("Target=\"/{new}\""));
    }
    put(parts, &rels_name(to), rels.into_bytes());
    Ok(())
}

fn escape(s: &str) -> String {
    quick_xml::escape::escape(s).into_owned()
}

/// Tên trang tính trong công thức: có nháy đơn khi cần, giống cách Excel ghi.
fn quoted(name: &str) -> String {
    format!("'{}'", name.replace('\'', "''"))
}

pub const BOOK: &str = "xl/workbook.xml";
const BOOK_RELS: &str = "xl/_rels/workbook.xml.rels";

pub fn unzip(xlsx: &[u8]) -> Result<Parts, String> {
    let mut zip = ZipArchive::new(Cursor::new(xlsx)).map_err(bad)?;
    let mut parts: Parts = Vec::new();
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).map_err(bad)?;
        if f.is_file() {
            let mut data = Vec::new();
            f.read_to_end(&mut data).map_err(bad)?;
            parts.push((f.name().to_string(), data));
        }
    }
    Ok(parts)
}

pub fn zip(parts: &Parts) -> Result<Vec<u8>, String> {
    let mut out = ZipWriter::new(Cursor::new(Vec::new()));
    for (name, data) in parts {
        out.start_file(name.as_str(), SimpleFileOptions::default()).map_err(bad)?;
        out.write_all(data).map_err(bad)?;
    }
    out.finish().map(Cursor::into_inner).map_err(bad)
}

/// Đường dẫn và thứ tự của trang tính tên `sheet_name`.
pub fn sheet_part(parts: &Parts, sheet_name: &str) -> Result<(String, usize), String> {
    let sheets = elements(&find_text(parts, BOOK)?, "sheet")?;
    let index = sheets
        .iter()
        .position(|s| s.get("name").is_some_and(|n| n == sheet_name))
        .ok_or_else(|| bad(format!("không có trang tính {sheet_name}")))?;
    let rid = sheets[index].get("r:id").cloned().unwrap_or_default();
    let target = elements(&find_text(parts, BOOK_RELS)?, "Relationship")?
        .into_iter()
        .find(|r| r.get("Id") == Some(&rid))
        .and_then(|r| r.get("Target").cloned())
        .ok_or_else(|| bad("thiếu liên kết tới trang tính"))?;
    Ok((resolve("xl", &target), index))
}

pub fn fill(template: &[u8], sheet_name: &str, pages: &[Page]) -> Result<Vec<u8>, String> {
    let mut parts = unzip(template)?;
    let mut book = find_text(&parts, BOOK)?;
    let mut rels = find_text(&parts, BOOK_RELS)?;
    let sheets = elements(&book, "sheet")?;
    let (sheet_part, index) = sheet_part(&parts, sheet_name)?;
    let original = find(&parts, &sheet_part)?.to_vec();

    let first = pages.first().ok_or("Không có trang nào để ghi.")?;
    put(&mut parts, &sheet_part, patch_sheet(&original, first, false)?);

    let mut max_id = sheets.iter().filter_map(|s| s.get("sheetId")?.parse::<u32>().ok()).max().unwrap_or(1);
    let print_names = local_names(&book, index)?;
    for (i, page) in pages.iter().enumerate().skip(1) {
        let n = i + 1;
        let part = copy_name(&parts, &sheet_part, n);
        put(&mut parts, &part, patch_sheet(&original, page, true)?);
        copy_content_type(&mut parts, &sheet_part, &part)?;
        copy_rels(&mut parts, &sheet_part, &part, n)?;

        max_id += 1;
        // Excel giới hạn tên trang tính 31 ký tự.
        let suffix = format!(" ({n})");
        let base: String = sheet_name.chars().take(31 - suffix.len()).collect();
        let name = format!("{base}{suffix}");
        let new_rid = format!("rIdTrang{n}");
        let sheet = format!(r#"<sheet name="{}" sheetId="{max_id}" r:id="{new_rid}"/>"#, escape(&name));
        book = insert_before(&book, "</sheets>", &sheet)?;
        for (key, value) in &print_names {
            let value = value.replace(&quoted(sheet_name), &quoted(&name)).replace(&format!("{sheet_name}!"), &format!("{}!", quoted(&name)));
            let d = format!(r#"<definedName name="{key}" localSheetId="{}">{}</definedName>"#, sheets.len() + i - 1, quick_xml::escape::partial_escape(&value));
            book = insert_before(&book, "</definedNames>", &d)?;
        }
        rels = insert_before(&rels, "</Relationships>", &format!(
            r#"<Relationship Id="{new_rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/{part}"/>"#
        ))?;
    }
    if pages.len() > 1 {
        put(&mut parts, BOOK, book.into_bytes());
        put(&mut parts, BOOK_RELS, rels.into_bytes());
    }

    zip(&parts)
}

/// Vùng in và tiêu đề in của trang tính thứ `index`.
pub fn local_names(book: &str, index: usize) -> Result<Vec<(String, String)>, String> {
    let mut reader = Reader::from_str(book);
    let mut out = Vec::new();
    loop {
        match reader.read_event().map_err(bad)? {
            Event::Eof => return Ok(out),
            Event::Start(e) if e.name().as_ref() == b"definedName" => {
                let name = attr(&e, "name").unwrap_or_default();
                let here = attr(&e, "localSheetId").is_some_and(|i| i == index.to_string());
                let value = reader.read_text(e.name()).map_err(bad)?;
                if here && name.starts_with("_xlnm.Print_") {
                    out.push((name, quick_xml::escape::unescape(&value).map_err(bad)?.into_owned()));
                }
            }
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{read, Cell};
    use calamine::{Reader as _, Xlsx};

    const TEMPLATE: &[u8] = include_bytes!("../../templates/so-dau-bai.xlsx");
    const NAME: &str = "Mâu Sổ đầu bài";

    fn part(xlsx: &[u8], name: &str) -> String {
        let mut z = ZipArchive::new(Cursor::new(xlsx)).unwrap();
        let mut s = String::new();
        z.by_name(name).unwrap().read_to_string(&mut s).unwrap();
        s
    }
    fn page(cells: &[(&str, &str)]) -> Page {
        cells.iter().map(|(a, b)| (a.to_string(), Value::Text(b.to_string()))).collect()
    }

    #[test]
    fn khong_dien_gi_thi_trang_tinh_y_nguyen() {
        let out = fill(TEMPLATE, NAME, &[Page::new()]).unwrap();
        for p in ["xl/worksheets/sheet1.xml", "xl/styles.xml", "xl/workbook.xml", "xl/sharedStrings.xml"] {
            assert_eq!(part(&out, p), part(TEMPLATE, p), "{p}");
        }
    }

    #[test]
    fn hai_trang_giong_het_ngoai_o_da_dien() {
        let pages = [page(&[("A13", "5"), ("J13", "a < b & \"c\"")]), page(&[("A13", "7"), ("N13", "ô mới")])];
        let out = fill(TEMPLATE, NAME, &pages).unwrap();
        let mut wb: Xlsx<_> = calamine::open_workbook_from_rs(Cursor::new(&out)).unwrap();
        assert_eq!(wb.sheet_names(), [NAME, "Mâu Sổ đầu bài (2)"]);
        let blank = read(TEMPLATE).unwrap().rows;
        let at = |wb: &mut Xlsx<_>, s: &str, r, c| wb.worksheet_range(s).unwrap().get_value((r, c)).map(|v| v.to_string()).unwrap_or_default();
        for (sheet, day) in [(NAME, "5"), ("Mâu Sổ đầu bài (2)", "7")] {
            assert_eq!(at(&mut wb, sheet, 12, 0), day);
            assert_eq!(Cell::Str(at(&mut wb, sheet, 13, 1)), blank[13][1]);
        }
        assert_eq!(at(&mut wb, NAME, 12, 9), "a < b & \"c\"");
        assert_eq!(at(&mut wb, "Mâu Sổ đầu bài (2)", 12, 13), "ô mới");
        let copy = part(&out, "xl/worksheets/sheet1_p2.xml");
        assert!(!copy.contains("tabSelected"));
        // Bỏ các ô đã điền ra thì hai trang phải giống hệt nhau.
        let clean = fill(TEMPLATE, NAME, &[Page::new(), Page::new()]).unwrap();
        assert_eq!(part(&clean, "xl/worksheets/sheet1_p2.xml"), part(TEMPLATE, "xl/worksheets/sheet1.xml").replace(" tabSelected=\"1\"", ""));
        let book = part(&out, "xl/workbook.xml");
        assert!(book.contains("localSheetId=\"1\">'Mâu Sổ đầu bài (2)'!$A$3:$M$28</definedName>"), "{book}");
        assert!(part(&out, "[Content_Types].xml").contains("/xl/worksheets/sheet1_p2.xml"));
        assert!(part(&out, "xl/worksheets/_rels/sheet1_p2.xml.rels").contains("/xl/printerSettings/printerSettings1_p2.bin"));
    }

    /// Số định dạng của ô trong mẫu, để đổi mẫu không phải sửa kiểm tra.
    fn style(cell: &str) -> String {
        let xml = part(TEMPLATE, "xl/worksheets/sheet1.xml");
        elements(&xml, "c").unwrap().into_iter().find(|c| c["r"] == cell).unwrap()["s"].clone()
    }

    #[test]
    fn co_chu_rieng_khong_doi_dinh_dang_o() {
        let v: Page = serde_json::from_str(r#"{"D13":{"text":"o\nx\no","font":"Wingdings","size":9}}"#).unwrap();
        let out = part(&fill(TEMPLATE, NAME, &[v]).unwrap(), "xl/worksheets/sheet1.xml");
        assert!(out.contains(&format!("<c r=\"D13\" s=\"{}\" t=\"inlineStr\"><is><r><rPr><rFont val=\"Wingdings\"/><charset val=\"2\"/><sz val=\"9\"/></rPr><t xml:space=\"preserve\">o\nx\no</t></r></is></c>", style("D13"))));
    }

    #[test]
    fn so_va_ngay() {
        let v: Page = serde_json::from_str(r#"{"A13":404,"B13":{"number":46224,"like":"A14"}}"#).unwrap();
        let out = part(&fill(TEMPLATE, NAME, &[v]).unwrap(), "xl/worksheets/sheet1.xml");
        assert!(out.contains(&format!("<c r=\"A13\" s=\"{}\"><v>404</v></c>", style("A13"))));
        assert!(out.contains(&format!("<c r=\"B13\" s=\"{}\"><v>46224</v></c>", style("A14"))));
    }

    #[test]
    fn mau_hong_thi_bao_loi() {
        assert!(fill(b"abc", NAME, &[Page::new()]).is_err());
        assert!(fill(TEMPLATE, "khác", &[Page::new()]).is_err());
        assert!(fill(TEMPLATE, NAME, &[page(&[("A999", "x")])]).is_err());
    }
}
