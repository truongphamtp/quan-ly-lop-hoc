//! Điền phiếu có các mục dài ngắn khác nhau mà mỗi phiếu luôn in vừa một trang A4:
//! thêm hoặc bớt dòng trống trong từng mục, rồi chỉnh chiều cao dòng cho vừa trang.
use crate::fill::*;
use quick_xml::events::{BytesStart, BytesText, Event};
use quick_xml::{Reader, Writer};
use std::collections::BTreeMap;

/// Một mục của phiếu. Số hàng tính theo mẫu.
#[derive(serde::Deserialize, Debug, Clone)]
pub struct Section {
    pub first: u32,
    pub last: u32,
    pub total: u32,
    /// Các dòng cần kê: cột → nội dung.
    pub rows: Vec<BTreeMap<String, Value>>,
    /// Các cột cần cộng ở dòng tổng.
    pub sums: Vec<String>,
}

const MARGIN: f64 = 0.3;
const A4: (f64, f64) = (595.3, 841.9);
/// Excel làm tròn tỷ lệ in và chiều cao dòng, nên chừa lại một ít.
const SAFE: f64 = 0.98;
const POINTS_PER_CHAR: f64 = 5.25;

struct Row<'a> {
    /// Định dạng riêng cho vài cột, thay cho định dạng của mẫu.
    styles: &'a BTreeMap<u32, String>,
    height: f64,
    /// Chiều cao đã đổi so với mẫu.
    resized: bool,
    /// Dòng kê của một mục: bỏ nội dung có sẵn trong mẫu, chỉ giữ định dạng.
    data: bool,
}

/// Hàng của mẫu nằm ở đâu trong phiếu mới. Mục có dòng bị bỏ thì lấy dòng cuối cùng còn lại.
struct RowMap {
    sections: Vec<(u32, u32, u32)>, // đầu, cuối, số dòng mới
}
impl RowMap {
    fn at(&self, n: u32, is_end: bool) -> u32 {
        let mut shift = 0i64;
        for &(first, last, count) in &self.sections {
            if n < first {
                break;
            }
            let start = i64::from(first) + shift;
            if n <= last {
                let k = if is_end && n == last { count - 1 } else { (n - first).min(count - 1) };
                return (start + i64::from(k)) as u32;
            }
            shift += i64::from(count) - i64::from(last - first + 1);
        }
        (i64::from(n) + shift) as u32
    }

    /// Đổi số hàng trong công thức, vùng in, vùng gộp ô: "SUM(G31:G43)", "'Tên'!$A$1:$K$50", "$4:$8".
    fn text(&self, s: &str) -> String {
        let b: Vec<char> = s.chars().collect();
        let mut out = String::new();
        let mut i = 0;
        let mut quoted = None;
        while i < b.len() {
            let c = b[i];
            if let Some(q) = quoted {
                if c == q {
                    quoted = None;
                }
                out.push(c);
                i += 1;
                continue;
            }
            if c == '\'' || c == '"' {
                quoted = Some(c);
                out.push(c);
                i += 1;
                continue;
            }
            if !(c.is_alphanumeric() || c == '$' || c == '_' || c == '.') {
                out.push(c);
                i += 1;
                continue;
            }
            let start = i;
            while i < b.len() && (b[i].is_alphanumeric() || matches!(b[i], '$' | '_' | '.')) {
                i += 1;
            }
            let word: String = b[start..i].iter().collect();
            let digits = word.chars().rev().take_while(char::is_ascii_digit).count();
            let head = &word[..word.len() - digits];
            let letters = head.trim_matches('$');
            let is_ref = digits > 0
                && b.get(i) != Some(&'(')
                && b.get(i) != Some(&'!')
                && (letters.is_empty() && head == "$" || (1..=3).contains(&letters.len()) && letters.chars().all(|c| c.is_ascii_uppercase()));
            match word[word.len() - digits..].parse::<u32>() {
                Ok(n) if is_ref => {
                    let is_end = start > 0 && b[start - 1] == ':';
                    out.push_str(&format!("{head}{}", self.at(n, is_end)));
                }
                _ => out.push_str(&word),
            }
        }
        out
    }
}

/// `<row>` của mẫu: số hàng → (nguyên văn, chiều cao, ẩn).
struct SheetRows {
    rows: BTreeMap<u32, (String, Option<f64>, bool)>,
    /// Phần trước và sau các hàng.
    before: String,
    after: String,
}

fn split_rows(xml: &str) -> Result<SheetRows, String> {
    let mut reader = Reader::from_str(xml);
    let mut rows = BTreeMap::new();
    let (mut start, mut end) = (None, 0);
    loop {
        let from = reader.buffer_position() as usize;
        let (e, open) = match reader.read_event().map_err(bad)? {
            Event::Eof => break,
            Event::Start(e) if e.name().as_ref() == b"row" => (e.into_owned(), true),
            Event::Empty(e) if e.name().as_ref() == b"row" => (e.into_owned(), false),
            _ => continue,
        };
        if open {
            reader.read_to_end(e.name()).map_err(bad)?;
        }
        end = reader.buffer_position() as usize;
        start.get_or_insert(from);
        let n = attr(&e, "r").and_then(|r| r.parse().ok()).ok_or_else(|| bad("hàng không có số"))?;
        let hidden = attr(&e, "hidden").is_some_and(|h| h == "1" || h == "true");
        rows.insert(n, (xml[from..end].to_string(), attr(&e, "ht").and_then(|h| h.parse().ok()), hidden));
    }
    let start = start.ok_or_else(|| bad("trang tính trống"))?;
    Ok(SheetRows { rows, before: xml[..start].into(), after: xml[end..].into() })
}

/// Viết lại một hàng của mẫu ở vị trí mới.
fn write_row(raw: &str, n: u32, row: &Row, map: &RowMap) -> Result<String, String> {
    let mut reader = Reader::from_str(raw);
    let mut w = Writer::new(Vec::with_capacity(raw.len() + 64));
    let mut in_formula = false;
    let renumber = |e: &BytesStart| -> Result<BytesStart<'static>, String> {
        let is_row = e.name().as_ref() == b"row";
        let mut out = BytesStart::new(String::from_utf8_lossy(e.name().as_ref()).into_owned());
        let special = if is_row { None } else { attr(e, "r").and_then(|r| split_ref(&r)).and_then(|(c, _)| row.styles.get(&c)) };
        for a in e.attributes().flatten() {
            let key = String::from_utf8_lossy(a.key.as_ref()).into_owned();
            let v = value(&a)?;
            match key.as_str() {
                "r" if is_row => out.push_attribute(("r", n.to_string().as_str())),
                "r" => out.push_attribute(("r", format!("{}{n}", v.trim_end_matches(|c: char| c.is_ascii_digit())).as_str())),
                "s" if !is_row && special.is_some() => {}
                "ht" | "customHeight" if is_row && row.resized => {}
                // Ô trống thì không còn kiểu dữ liệu.
                "t" if row.data && !is_row => {}
                _ => out.push_attribute((key.as_str(), v.as_str())),
            }
        }
        if let Some(s) = special {
            out.push_attribute(("s", s.as_str()));
        }
        if is_row && row.resized {
            out.push_attribute(("ht", format!("{:.2}", row.height).as_str()));
            out.push_attribute(("customHeight", "1"));
        }
        Ok(out)
    };
    loop {
        let ev = match reader.read_event().map_err(bad)? {
            Event::Eof => break,
            Event::Start(e) if e.name().as_ref() == b"row" => Event::Start(renumber(&e)?),
            Event::Empty(e) if matches!(e.name().as_ref(), b"row" | b"c") => Event::Empty(renumber(&e)?),
            Event::Start(e) if e.name().as_ref() == b"c" => {
                let new = renumber(&e)?;
                if row.data {
                    reader.read_to_end(e.name()).map_err(bad)?;
                    Event::Empty(new)
                } else {
                    Event::Start(new)
                }
            }
            Event::Start(e) if e.name().as_ref() == b"f" => {
                in_formula = true;
                let mut f = BytesStart::new("f");
                for a in e.attributes().flatten() {
                    let v = value(&a)?;
                    f.push_attribute((String::from_utf8_lossy(a.key.as_ref()).as_ref(), if a.key.as_ref() == b"ref" { map.text(&v) } else { v }.as_str()));
                }
                Event::Start(f)
            }
            Event::Text(t) if in_formula => {
                let s = t.unescape().map_err(bad)?.into_owned();
                Event::Text(BytesText::new(&map.text(&s)).into_owned())
            }
            Event::End(e) => {
                in_formula = false;
                Event::End(e.into_owned())
            }
            e => e.into_owned(),
        };
        w.write_event(ev).map_err(bad)?;
    }
    String::from_utf8(w.into_inner()).map_err(bad)
}

/// Công thức dùng chung có bản gốc nằm trong dòng kê sẽ mất gốc khi dòng đó được làm trống, và Excel báo file hỏng.
/// Xoá nội dung các ô dựa vào nó ở những hàng khác.
fn drop_orphans(raw: &str, lost: &[String]) -> String {
    let mut out = String::new();
    let mut rest = raw;
    while let Some(end) = rest.find("</c>").map(|i| i + 4) {
        let cell = &rest[..end];
        let start = cell.rfind("<c ").unwrap_or(0);
        if lost.iter().any(|si| cell[start..].contains(&format!("si=\"{si}\""))) {
            let open = &cell[start..start + cell[start..].find('>').unwrap_or(0)];
            out.push_str(&cell[..start]);
            out.push_str(&open.replace(" t=\"str\"", "").replace(" t=\"b\"", "").replace(" t=\"e\"", ""));
            out.push_str("/>");
        } else {
            out.push_str(cell);
        }
        rest = &rest[end..];
    }
    out + rest
}

/// Bề rộng các cột từ A đến `last`, tính bằng ký tự.
fn widths(before: &str, last: u32) -> Result<Vec<f64>, String> {
    let default = elements(before, "sheetFormatPr")?.first().and_then(|f| f.get("defaultColWidth")?.parse().ok()).unwrap_or(9.14);
    let mut out = vec![default; last as usize];
    for c in elements(before, "col")? {
        let n = |k: &str| c.get(k).and_then(|v| v.parse::<u32>().ok()).unwrap_or(0);
        let w = if c.get("hidden").is_some_and(|h| h == "1") { 0.0 } else { c.get("width").and_then(|v| v.parse().ok()).unwrap_or(default) };
        for i in n("min").max(1)..=n("max").min(last) {
            out[i as usize - 1] = w;
        }
    }
    Ok(out)
}

/// Số dòng chữ của một ô khi cho xuống dòng, với chữ cỡ 12.
fn lines(col: &str, v: &Value, widths: &[f64]) -> f64 {
    let Value::Text(t) = v else { return 1.0 };
    let w = column(col).and_then(|c| widths.get(c as usize - 1)).copied().unwrap_or(9.0);
    (t.chars().count() as f64 / w.max(1.0)).ceil().max(1.0)
}
fn column(col: &str) -> Option<u32> {
    split_ref(&format!("{col}1")).map(|x| x.0)
}

/// Chiều cao đủ để chữ xuống dòng không bị cắt.
fn text_height(row: &BTreeMap<String, Value>, widths: &[f64]) -> f64 {
    row.iter().map(|(c, v)| lines(c, v, widths)).fold(1.0, f64::max) * 16.0 + 2.0
}

/// Thêm bản sao của định dạng số `style` nhưng cho chữ xuống dòng. Trả về số của định dạng mới.
fn wrapped_style(styles: &mut String, style: usize) -> Option<String> {
    let start = styles.find("<cellXfs")?;
    let end = start + styles[start..].find("</cellXfs>")?;
    let mut all = Vec::new();
    let mut at = start + styles[start..].find('>')? + 1;
    while let Some(i) = styles[at..end].find("<xf") {
        let from = at + i;
        let close = from + styles[from..].find('>')? + 1;
        at = if styles[..close].ends_with("/>") { close } else { from + styles[from..].find("</xf>")? + 5 };
        all.push(styles[from..at].to_string());
    }
    let mut xf = all.get(style)?.clone();
    if let Some(i) = xf.find("<alignment") {
        let len = xf[i..].find('>')?;
        let tag = xf[i..i + len].replace(" wrapText=\"0\"", "").replace(" wrapText=\"1\"", "").replace(" shrinkToFit=\"1\"", "");
        xf.replace_range(i..i + len, &tag.replacen("<alignment", "<alignment wrapText=\"1\"", 1));
    } else if xf.ends_with("/>") {
        xf = format!("{}><alignment wrapText=\"1\"/></xf>", xf.trim_end_matches("/>"));
    } else {
        let i = xf.find('>')? + 1;
        xf.insert_str(i, "<alignment wrapText=\"1\"/>");
    }
    if !xf.contains("applyAlignment=\"1\"") {
        xf = xf.replace(" applyAlignment=\"0\"", "").replacen("<xf", "<xf applyAlignment=\"1\"", 1);
    }
    styles.insert_str(end, &xf);
    let open = start + styles[start..].find('>')?;
    let head = format!("<cellXfs count=\"{}\"", all.len() + 1);
    styles.replace_range(start..open, &head);
    Some(all.len().to_string())
}

/// Bỏ các phần tử con trực tiếp tên `tags`; trả về nội dung còn lại và vị trí phần tử đầu tiên đã bỏ.
fn cut(xml: &str, tags: &[&str]) -> (String, Option<usize>) {
    let mut out = xml.to_string();
    let mut at = None;
    for t in tags {
        while let Some(i) = [' ', '/', '>'].iter().filter_map(|c| out.find(&format!("<{t}{c}"))).min() {
            let close = i + out[i..].find('>').unwrap_or(0) + 1;
            let end = if out[i..close].ends_with("/>") { close } else { out[i..].find(&format!("</{t}>")).map_or(close, |e| i + e + t.len() + 3) };
            out.replace_range(i..end, "");
            at = Some(at.map_or(i, |x: usize| x.min(i)));
        }
    }
    (out, at)
}

/// In vừa đúng một trang A4.
fn one_page(before: &str, after: &str, landscape: bool) -> Result<(String, String), String> {
    let mut head = before.to_string();
    if let Some(i) = head.find("<pageSetUpPr") {
        let end = i + head[i..].find('>').ok_or_else(|| bad("pageSetUpPr"))? + 1;
        head.replace_range(i..end, r#"<pageSetUpPr fitToPage="1"/>"#);
    } else if let Some(i) = head.find("</sheetPr>") {
        head.insert_str(i, r#"<pageSetUpPr fitToPage="1"/>"#);
    } else {
        let (cleaned, at) = cut(&head, &["sheetPr"]);
        head = cleaned;
        let i = at.or_else(|| head.find("<worksheet").and_then(|w| Some(w + head[w..].find('>')? + 1))).ok_or_else(|| bad("worksheet"))?;
        head.insert_str(i, r#"<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>"#);
    }
    let (tail, _) = cut(after, &["rowBreaks", "colBreaks"]);
    let (mut tail, at) = cut(&tail, &["printOptions", "pageMargins", "pageSetup"]);
    let next = ["<headerFooter", "<customProperties", "<cellWatches", "<ignoredErrors", "<smartTags", "<drawing", "<legacyDrawing", "<picture", "<oleObjects", "<controls", "<webPublishItems", "<tableParts", "<extLst", "</worksheet>"];
    let i = at.or_else(|| next.iter().filter_map(|t| tail.find(t)).min()).ok_or_else(|| bad("worksheet"))?;
    let side = if landscape { "landscape" } else { "portrait" };
    tail.insert_str(
        i,
        &format!(
            r#"<printOptions horizontalCentered="1"/><pageMargins left="{MARGIN}" right="{MARGIN}" top="{MARGIN}" bottom="{MARGIN}" header="0.1" footer="0.1"/><pageSetup paperSize="9" orientation="{side}" fitToWidth="1" fitToHeight="1"/>"#
        ),
    );
    Ok((head, tail))
}

/// Đổi các thuộc tính chỉ vị trí ô ở phần trước và sau các hàng.
fn move_refs(xml: &str, map: &RowMap, data: &[(u32, u32, u32)]) -> Result<String, String> {
    // Phần này là mảnh XML không trọn thẻ nên sửa trên chữ, không dựng lại.
    let mut out = String::new();
    let mut merges = Vec::new();
    let mut rest = xml;
    while let Some(i) = rest.find("<mergeCell ") {
        let end = i + rest[i..].find('>').ok_or_else(|| bad("mergeCell"))? + 1;
        let tag = &rest[i..end];
        let r = tag.split("ref=\"").nth(1).and_then(|x| x.split('"').next()).unwrap_or_default();
        out.push_str(&rest[..i]);
        rest = rest[end..].strip_prefix("</mergeCell>").unwrap_or(&rest[end..]);
        let (a, b) = r.split_once(':').unwrap_or((r, r));
        let (Some((_, r1)), Some((_, r2))) = (split_ref(a), split_ref(b)) else { continue };
        let col = |s: &str| s.trim_end_matches(|c: char| c.is_ascii_digit()).to_string();
        match data.iter().find(|d| r1 <= d.1 && r2 >= d.0) {
            // Ô gộp ngang trong dòng kê: dòng nào cũng gộp như vậy.
            Some(d) => {
                if r1 == d.0 && r1 == r2 {
                    let start = map.at(d.0, false);
                    merges.extend((start..start + d.2).map(|n| format!("{}{n}:{}{n}", col(a), col(b))));
                }
            }
            None => merges.push(map.text(r)),
        }
    }
    out.push_str(rest);
    if let (Some(i), false) = (out.find("<mergeCells"), merges.is_empty()) {
        let (cleaned, _) = cut(&out, &["mergeCells"]);
        let all: String = merges.iter().map(|m| format!(r#"<mergeCell ref="{m}"/>"#)).collect();
        out = format!(r#"{}<mergeCells count="{}">{all}</mergeCells>{}"#, &cleaned[..i], merges.len(), &cleaned[i..]);
    }
    for (open, close) in [(" sqref=\"", '"'), ("<xm:sqref>", '<')] {
        let mut done = String::new();
        let mut rest = out.as_str();
        while let Some(i) = rest.find(open) {
            let from = i + open.len();
            let len = rest[from..].find(close).unwrap_or(0);
            done.push_str(&rest[..from]);
            done.push_str(&map.text(&rest[from..from + len]));
            rest = &rest[from + len..];
        }
        done.push_str(rest);
        out = done;
    }
    Ok(out)
}

/// Chọn số dòng cho từng mục và chiều cao từng dòng kê. `base` là chiều cao dòng kê của mẫu.
fn balance(sections: &[Section], base: &[f64], need: &[Vec<f64>], fixed: f64, allowed: f64) -> Vec<Vec<f64>> {
    let mut out: Vec<Vec<f64>> = need.iter().zip(base).map(|(n, b)| if n.is_empty() { vec![*b] } else { n.iter().map(|x| x.max(*b)).collect() }).collect();
    let sum = |rows: &[Vec<f64>]| rows.iter().flatten().sum::<f64>();
    // Còn chỗ thì thêm dòng trống, lần lượt cho mục đang có ít dòng trống nhất.
    while let Some(i) = (0..out.len()).min_by_key(|&i| out[i].len() - sections[i].rows.len()) {
        if fixed + sum(&out) + base[i] > allowed {
            break;
        }
        out[i].push(base[i]);
    }
    let rows = sum(&out);
    let ratio = ((allowed - fixed) / rows).clamp(0.6, 1.2);
    for (i, s) in out.iter_mut().enumerate() {
        for (k, h) in s.iter_mut().enumerate() {
            let least = need[i].get(k).copied().unwrap_or(18.0).min(*h);
            *h = (*h * ratio).max(least);
        }
    }
    out
}

pub fn fit(template: &[u8], sheet_name: &str, cells: &Page, sections: &[Section]) -> Result<Vec<u8>, String> {
    let mut parts = unzip(template)?;
    let (sheet_part, index) = sheet_part(&parts, sheet_name)?;
    let xml = find_text(&parts, &sheet_part)?;
    let SheetRows { rows, before, after } = split_rows(&xml)?;
    if sections.iter().any(|s| s.last < s.first || s.total <= s.last || !(s.first..=s.last).all(|r| rows.contains_key(&r))) || sections.windows(2).any(|w| w[1].first <= w[0].total) {
        return Err(bad("các mục của phiếu không đúng thứ tự"));
    }

    let last_row = *rows.keys().next_back().unwrap_or(&1);
    let mut book = find_text(&parts, BOOK)?;
    // Vùng in của mẫu, ví dụ 'Chấm bài'!$A$1:$K$50. Không có thì in cả trang tính.
    let area = local_names(&book, index)?.into_iter().find(|n| n.0 == "_xlnm.Print_Area").and_then(|(_, v)| {
        let (_, b) = v.rsplit_once('!')?.1.split_once(':')?;
        split_ref(&b.replace('$', ""))
    });
    let (last_col, last_print) = area.unwrap_or_else(|| {
        let col = rows.values().flat_map(|r| elements(&r.0, "c").unwrap_or_default()).filter_map(|c| split_ref(c.get("r")?)).map(|x| x.0).max();
        (col.unwrap_or(1), last_row)
    });

    let widths = widths(&before, last_col)?;
    let landscape = elements(&format!("<x>{}", &after[after.find("</sheetData>").map_or(0, |i| i + 12)..]).replace("</worksheet>", "</x>"), "pageSetup")?.first().is_some_and(|p| p.get("orientation").is_some_and(|o| o == "landscape"));
    let (w, h) = if landscape { (A4.1, A4.0) } else { A4 };
    let scale = ((w - 2.0 * 72.0 * MARGIN) / (widths.iter().sum::<f64>() * POINTS_PER_CHAR)).min(1.0);
    let allowed = (h - 2.0 * 72.0 * MARGIN) / scale * SAFE;

    let default = elements(&before, "sheetFormatPr")?.first().and_then(|f| f.get("defaultRowHeight")?.parse().ok()).unwrap_or(15.0);
    let height = |n: u32| match rows.get(&n) {
        Some((_, _, true)) => 0.0,
        Some((_, h, _)) => h.unwrap_or(default),
        None => default,
    };
    let in_section = |n: u32| sections.iter().any(|s| (s.first..=s.last).contains(&n));
    let fixed: f64 = (1..=last_print).filter(|n| !in_section(*n)).map(height).sum();
    let base: Vec<f64> = sections.iter().map(|s| height(s.first)).collect();
    let need: Vec<Vec<f64>> = sections.iter().map(|s| s.rows.iter().map(|r| text_height(r, &widths)).collect()).collect();
    let plan = balance(sections, &base, &need, fixed, allowed);

    let spans: Vec<(u32, u32, u32)> = sections.iter().zip(&plan).map(|(s, p)| (s.first, s.last, p.len() as u32)).collect();
    let map = RowMap { sections: spans.clone() };
    let mut lost = Vec::new();
    for (_, (raw, ..)) in rows.iter().filter(|r| in_section(*r.0)) {
        lost.extend(elements(raw, "f")?.into_iter().filter(|f| f.contains_key("ref")).filter_map(|f| f.get("si").cloned()));
    }
    const STYLES: &str = "xl/styles.xml";
    let mut styles = find_text(&parts, STYLES)?;
    let none = BTreeMap::new();
    let mut body = String::new();
    let mut n = 1;
    while n <= last_row {
        if let Some(i) = sections.iter().position(|s| s.first == n) {
            let (s, p) = (&sections[i], &plan[i]);
            // Mọi dòng theo định dạng của dòng đầu: trong mẫu có dòng chữ đậm, chữ to khác nhau.
            let raw = &rows[&s.first].0;
            let mut wrap = BTreeMap::new();
            for c in elements(raw, "c")? {
                let Some((col, _)) = c.get("r").and_then(|r| split_ref(r)) else { continue };
                if s.rows.iter().flatten().any(|(name, v)| column(name) == Some(col) && lines(name, v, &widths) > 1.0) {
                    let old = c.get("s").and_then(|s| s.parse().ok()).unwrap_or(0);
                    wrap.extend(wrapped_style(&mut styles, old).map(|new| (col, new)));
                }
            }
            for (k, h) in p.iter().enumerate() {
                let row = Row { styles: &wrap, height: *h, resized: true, data: true };
                body.push_str(&write_row(raw, map.at(s.first, false) + k as u32, &row, &map)?);
            }
            n = s.last + 1;
            continue;
        }
        if let Some((raw, h, _)) = rows.get(&n) {
            body.push_str(&write_row(&drop_orphans(raw, &lost), map.at(n, false), &Row { styles: &none, height: h.unwrap_or(default), resized: false, data: false }, &map)?);
        }
        n += 1;
    }

    let mut page: Page = Page::new();
    let place = |r: &str| map.text(r);
    let moved = |v: &Value| match v {
        Value::Like { number, like } => Value::Like { number: *number, like: place(like) },
        v => v.clone(),
    };
    for (r, v) in cells {
        page.insert(place(r), moved(v));
    }
    for s in sections {
        let start = map.at(s.first, false);
        for (k, row) in s.rows.iter().enumerate() {
            for (col, v) in row {
                page.insert(format!("{col}{}", start + k as u32), moved(v));
            }
        }
        for col in &s.sums {
            let number: f64 = s.rows.iter().map(|r| if let Some(Value::Num(n)) = r.get(col) { *n } else { 0.0 }).sum();
            let formula = format!("SUM({col}{start}:{col}{})", map.at(s.last, true));
            page.insert(format!("{col}{}", map.at(s.total, false)), if number == 0.0 { Value::Text(String::new()) } else { Value::Formula { formula, number } });
        }
    }

    let (before, after) = one_page(&move_refs(&before, &map, &spans)?, &move_refs(&after, &map, &spans)?, landscape)?;
    let before = reset_view(&before);
    put(&mut parts, &sheet_part, patch_sheet(format!("{before}{body}{after}").as_bytes(), &page, false)?);
    put(&mut parts, STYLES, styles.into_bytes());
    book = move_names(&book, index, &map)?;
    put(&mut parts, BOOK, book.into_bytes());
    zip(&parts)
}

/// Mở file ra ở đầu trang, vì vị trí đang xem trong mẫu không còn đúng.
fn reset_view(before: &str) -> String {
    let mut out = before.to_string();
    for (key, new) in [("topLeftCell=\"", "A1"), ("activeCell=\"", "A1"), (" sqref=\"", "A1")] {
        if let Some(i) = out.find(key).map(|i| i + key.len()) {
            let len = out[i..].find('"').unwrap_or(0);
            out.replace_range(i..i + len, new);
        }
    }
    out
}

/// Vùng in, tiêu đề in của trang tính này theo số hàng mới.
fn move_names(book: &str, index: usize, map: &RowMap) -> Result<String, String> {
    let mut reader = Reader::from_str(book);
    let mut w = Writer::new(Vec::with_capacity(book.len()));
    let mut here = false;
    loop {
        let e = match reader.read_event().map_err(bad)? {
            Event::Eof => break,
            Event::Start(e) => {
                here = e.name().as_ref() == b"definedName" && attr(&e, "localSheetId").is_some_and(|i| i == index.to_string());
                Event::Start(e)
            }
            Event::Text(t) if here => Event::Text(BytesText::new(&map.text(&t.unescape().map_err(bad)?)).into_owned()),
            e => e,
        };
        w.write_event(e).map_err(bad)?;
    }
    String::from_utf8(w.into_inner()).map_err(bad)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn doi_so_hang() {
        let m = RowMap { sections: vec![(15, 25, 3), (31, 43, 20)] };
        assert_eq!(m.text("'Lớp 5'!$A$1:$K$50"), "'Lớp 5'!$A$1:$K$49");
        assert_eq!(m.text("SUM(G15:G25)+G26*LOG10(2)"), "SUM(G15:G17)+G18*LOG10(2)");
        assert_eq!(m.text("$4:$8"), "$4:$8");
        assert_eq!(m.text("D18 D13 D20:D21 F31:F43"), "D17 D13 D17:D17 F23:F42");
    }

    #[test]
    fn cong_thuc_mat_goc_thi_bo() {
        let raw = r#"<row r="26"><c r="C26" s="3" t="str"><f t="shared" si="0"/><v>a</v></c><c r="D26"><f t="shared" si="1"/></c><c r="E26"/></row>"#;
        assert_eq!(drop_orphans(raw, &["0".into()]), r#"<row r="26"><c r="C26" s="3"/><c r="D26"><f t="shared" si="1"/></c><c r="E26"/></row>"#);
    }

    fn row(name: &str) -> BTreeMap<String, Value> {
        [("D".to_string(), Value::Text(name.into())), ("G".to_string(), Value::Num(30.0))].into()
    }

    #[test]
    fn luon_vua_mot_trang_va_can_doi_dong_trong() {
        let t = include_bytes!("../../templates/phieu-ke.xlsx");
        for (a, b) in [(0, 0), (0, 9), (30, 2), (12, 12)] {
            let s = |first, last, total, n| Section { first, last, total, rows: vec![row("Thanh toán quốc tế"); n], sums: vec!["G".into()] };
            let sections = [s(15, 25, 26, a), s(31, 43, 44, b)];
            let out = fit(t, "Chấm bài", &[("D9".to_string(), Value::Text("Tên".into()))].into(), &sections).unwrap();
            let parts = unzip(&out).unwrap();
            let xml = find_text(&parts, "xl/worksheets/sheet1.xml").unwrap();
            let numbers: Vec<u32> = elements(&xml, "row").unwrap().iter().map(|r| r["r"].parse().unwrap()).collect();
            assert!(numbers.windows(2).all(|w| w[0] < w[1]), "{numbers:?}");
            let total: f64 = elements(&xml, "row").unwrap().iter().filter(|r| r.get("hidden").is_none()).map(|r| r.get("ht").map_or(12.75, |h| h.parse::<f64>().unwrap())).sum();
            assert!(total < 1290.0, "{a} {b}: {total}");
            if a + b < 20 {
                assert!(total > 1150.0, "{a} {b}: {total}");
            }
            assert!(xml.contains(r#"fitToHeight="1""#) && !xml.contains("<colBreaks"));
            let book = find_text(&parts, BOOK).unwrap();
            assert!(book.contains(&format!("!$A$1:$K${}<", numbers.last().unwrap())), "{book}");
            if b > 0 {
                assert!(xml.contains(&format!("<v>{}</v>", b * 30)) && xml.contains("<f>SUM(G"));
            }
        }
    }
}
