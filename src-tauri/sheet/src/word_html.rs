//! Chuyển thân file Word thành HTML đơn giản (đoạn, bảng, đậm, nghiêng, gạch chân, căn lề) để đưa vào trình soạn thảo.
//! Mọi chữ đều được mã hoá, nên kết quả không bao giờ chứa thẻ lấy từ file.
use crate::word::{char_name, pieces, streams, u16_at, u32_at, xml_part, BAD};
use quick_xml::events::{BytesStart, Event};
use quick_xml::Reader;
use std::collections::BTreeSet;

#[derive(Clone, Copy, Default, PartialEq)]
struct Look {
    bold: bool,
    italic: bool,
    under: bool,
}
#[derive(Default)]
struct Para {
    align: &'static str,
    list: bool,
    runs: Vec<(Look, String)>,
}
#[derive(Default)]
struct Cell {
    paras: Vec<Para>,
    span: usize,
    /// Ô nối tiếp ô phía trên.
    goes_on: bool,
}
type Row = Vec<Cell>;
enum Block {
    Para(Para),
    Table(Vec<Row>),
}

pub fn word_html(bytes: &[u8]) -> Result<String, String> {
    let blocks = if bytes.starts_with(b"PK") { docx(bytes)? } else { doc(bytes)? };
    Ok(render(&blocks))
}

fn escape(s: &str, out: &mut String) {
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\n' => out.push_str("<br />"),
            c => out.push(c),
        }
    }
}

impl Para {
    fn push(&mut self, look: Look, s: &str) {
        match self.runs.last_mut() {
            Some((l, t)) if *l == look => t.push_str(s),
            _ => self.runs.push((look, s.into())),
        }
    }
    fn is_empty(&self) -> bool {
        self.runs.iter().all(|r| r.1.trim().is_empty())
    }
    fn html(&self, out: &mut String) {
        out.push_str("<p");
        if !self.align.is_empty() {
            out.push_str(&format!(" style=\"text-align:{}\"", self.align));
        }
        out.push('>');
        if self.is_empty() {
            out.push_str("&nbsp;");
        } else if self.list {
            out.push_str("• ");
        }
        for (l, t) in &self.runs {
            // Khoảng trắng không cần định dạng; bớt thẻ thừa.
            let l = if t.trim().is_empty() { Look::default() } else { *l };
            let tags = [(l.bold, "strong"), (l.italic, "em"), (l.under, "u")];
            for (_, t) in tags.iter().filter(|x| x.0) {
                out.push_str(&format!("<{t}>"));
            }
            escape(t, out);
            for (_, t) in tags.iter().rev().filter(|x| x.0) {
                out.push_str(&format!("</{t}>"));
            }
        }
        out.push_str("</p>\n");
    }
}

fn render(blocks: &[Block]) -> String {
    let mut out = String::new();
    for b in blocks {
        match b {
            Block::Para(p) => p.html(&mut out),
            Block::Table(rows) => {
                out.push_str("<table border=\"1\" cellpadding=\"5\" cellspacing=\"0\" style=\"border-collapse:collapse;width:100%\"><tbody>\n");
                for (y, row) in rows.iter().enumerate() {
                    out.push_str("<tr>");
                    let mut at = 0;
                    for cell in row {
                        let col = at;
                        at += cell.span.max(1);
                        if cell.goes_on && y > 0 {
                            continue;
                        }
                        let below = rows[y + 1..].iter().take_while(|r| cell_at(r, col).is_some_and(|c| c.goes_on)).count();
                        out.push_str("<td");
                        if cell.span > 1 {
                            out.push_str(&format!(" colspan=\"{}\"", cell.span));
                        }
                        if below > 0 {
                            out.push_str(&format!(" rowspan=\"{}\"", below + 1));
                        }
                        out.push_str(" style=\"vertical-align:top\">");
                        cell.paras.iter().for_each(|p| p.html(&mut out));
                        out.push_str("</td>");
                    }
                    out.push_str("</tr>\n");
                }
                out.push_str("</tbody></table>\n");
            }
        }
    }
    out
}

fn cell_at(row: &Row, col: usize) -> Option<&Cell> {
    let mut at = 0;
    row.iter().find(|c| {
        let here = at == col;
        at += c.span.max(1);
        here
    })
}

/// Ký hiệu của phông Wingdings, chủ yếu là các ô đánh dấu trong đề cương.
fn symbol(code: u16) -> char {
    match code & 0xFF {
        0xA8 | 0x6F | 0x71 | 0x72 => '☐',
        0xFE | 0x52 => '☑',
        0xFD | 0x53 | 0x54 | 0x78 => '☒',
        0xFC => '✓',
        0xE0 | 0xF0 => '→',
        _ => '•',
    }
}

// ---------- .docx ----------

fn attr(e: &BytesStart, name: &[u8]) -> Option<String> {
    e.attributes().flatten().find(|a| a.key.local_name().as_ref() == name).map(|a| String::from_utf8_lossy(&a.value).into_owned())
}
/// `<w:b/>` là bật, `<w:b w:val="0"/>` là tắt.
fn on(e: &BytesStart) -> bool {
    !matches!(attr(e, b"val").as_deref(), Some("0" | "false" | "none" | "off"))
}

fn docx(bytes: &[u8]) -> Result<Vec<Block>, String> {
    let xml = xml_part(bytes, "word/document.xml")?;
    let mut r = Reader::from_str(&xml);
    r.config_mut().expand_empty_elements = true;
    let mut blocks = Vec::new();
    // Bảng lồng trong ô được trải thành các đoạn của ô ngoài.
    let (mut depth, mut skip, mut in_text, mut in_run) = (0, 0, false, false);
    let mut rows: Vec<Row> = Vec::new();
    let mut open: Vec<Para> = Vec::new();
    let mut look = Look::default();
    loop {
        match r.read_event().map_err(|_| BAD)? {
            Event::Eof => break,
            Event::Start(e) => match e.local_name().as_ref() {
                b"Fallback" => skip += 1,
                _ if skip > 0 => {}
                b"tbl" => depth += 1,
                b"tr" if depth == 1 => rows.push(Vec::new()),
                b"tc" if depth == 1 => {
                    if let Some(row) = rows.last_mut() {
                        row.push(Cell { span: 1, ..Default::default() });
                    }
                }
                b"gridSpan" if depth == 1 => {
                    if let (Some(c), Some(n)) = (rows.last_mut().and_then(|x| x.last_mut()), attr(&e, b"val").and_then(|v| v.parse::<usize>().ok())) {
                        c.span = n.clamp(1, 60);
                    }
                }
                b"vMerge" if depth == 1 => {
                    if let Some(c) = rows.last_mut().and_then(|x| x.last_mut()) {
                        c.goes_on = attr(&e, b"val").as_deref() != Some("restart");
                    }
                }
                b"p" => open.push(Para::default()),
                b"jc" => {
                    if let Some(p) = open.last_mut() {
                        p.align = match attr(&e, b"val").as_deref() {
                            Some("center") => "center",
                            Some("right" | "end") => "right",
                            Some("both") => "justify",
                            _ => "",
                        };
                    }
                }
                b"numId" => {
                    if let Some(p) = open.last_mut() {
                        p.list = attr(&e, b"val").as_deref() != Some("0");
                    }
                }
                b"r" => {
                    in_run = true;
                    look = Look::default();
                }
                b"b" if in_run => look.bold = on(&e),
                b"i" if in_run => look.italic = on(&e),
                b"u" if in_run => look.under = on(&e),
                b"t" => in_text = true,
                name => {
                    if let (Some(p), true) = (open.last_mut(), in_run) {
                        match name {
                            b"tab" => p.push(look, "\u{a0}\u{a0} "),
                            b"br" | b"cr" => p.push(look, "\n"),
                            b"noBreakHyphen" => p.push(look, "-"),
                            b"sym" => {
                                let c = attr(&e, b"char").and_then(|v| u16::from_str_radix(&v, 16).ok()).unwrap_or(0);
                                p.push(look, &symbol(c).to_string());
                            }
                            _ => {}
                        }
                    }
                }
            },
            Event::End(e) => match e.local_name().as_ref() {
                b"Fallback" => skip -= 1,
                _ if skip > 0 => {}
                b"t" => in_text = false,
                b"r" => in_run = false,
                b"p" => {
                    if let Some(p) = open.pop() {
                        match rows.last_mut().and_then(|x| x.last_mut()) {
                            Some(c) if depth > 0 => c.paras.push(p),
                            _ => blocks.push(Block::Para(p)),
                        }
                    }
                }
                b"tbl" => {
                    depth -= 1;
                    if depth == 0 {
                        blocks.push(Block::Table(std::mem::take(&mut rows)));
                    }
                }
                _ => {}
            },
            Event::Text(t) if in_text && skip == 0 => {
                if let Some(p) = open.last_mut() {
                    p.push(look, &t.unescape().map_err(|_| BAD)?);
                }
            }
            _ => {}
        }
    }
    Ok(blocks)
}

// ---------- .doc ----------

/// Các thuộc tính (sprm) trong một nhóm: mã và phần dữ liệu.
fn sprms(mut b: &[u8]) -> Vec<(u16, &[u8])> {
    let mut out = Vec::new();
    while let Some(op) = u16_at(b, 0) {
        let (head, len) = match op >> 13 {
            0 | 1 => (2, 1),
            2 | 4 | 5 => (2, 2),
            3 => (2, 4),
            7 => (2, 3),
            _ if op == 0xD608 => (4, (u16_at(b, 2).unwrap_or(1) as usize).saturating_sub(1)),
            _ => (3, b.get(2).map_or(0, |&n| n as usize)),
        };
        let Some(data) = b.get(head..head + len) else { break };
        out.push((op, data));
        b = &b[head + len..];
    }
    out
}

/// Các quãng có định dạng riêng: (từ, đến, nhóm thuộc tính), theo vị trí byte trong file.
fn formats<'a>(main: &'a [u8], table: &[u8], fib: usize, paragraph: bool) -> Vec<(usize, usize, &'a [u8])> {
    let mut out = Vec::new();
    let plc = u32_at(main, fib).zip(u32_at(main, fib + 4)).and_then(|(at, n)| table.get(at..at.checked_add(n)?));
    let Some(plc) = plc.filter(|p| p.len() > 8) else { return out };
    let n = (plc.len() - 4) / 8;
    for i in 0..n {
        let Some(page) = u32_at(plc, (n + 1) * 4 + i * 4).map(|x| (x & 0x3F_FFFF) * 512).and_then(|at| main.get(at..at + 512)) else { continue };
        let count = page[511] as usize;
        for k in 0..count {
            let (Some(a), Some(b)) = (u32_at(page, k * 4), u32_at(page, k * 4 + 4)) else { break };
            let size = if paragraph { 13 } else { 1 };
            let at = page.get((count + 1) * 4 + k * size).map_or(0, |&x| x as usize * 2);
            let grp = (at > 0).then(|| {
                let cb = page[at] as usize;
                if !paragraph {
                    return page.get(at + 1..at + 1 + cb);
                }
                // Hai byte đầu là mã kiểu đoạn.
                if cb == 0 {
                    page.get(at + 4..at + 2 + 2 * *page.get(at + 1)? as usize)
                } else {
                    page.get(at + 3..at + 2 * cb)
                }
            });
            out.push((a, b, grp.flatten().unwrap_or(&[])));
        }
    }
    out.sort_by_key(|x| x.0);
    out
}
fn format_at<'a>(all: &[(usize, usize, &'a [u8])], at: usize) -> &'a [u8] {
    let i = all.partition_point(|x| x.0 <= at);
    i.checked_sub(1).map(|i| all[i]).filter(|x| at < x.1).map_or(&[], |x| x.2)
}

fn doc(bytes: &[u8]) -> Result<Vec<Block>, String> {
    let (main, table) = streams(bytes)?;
    let chars = pieces(&main, &table).ok_or(BAD)?;
    let (papx, chpx) = (formats(&main, &table, 0x102, true), formats(&main, &table, 0xFA, false));
    let mut blocks: Vec<Block> = Vec::new();
    // Hàng đang đọc, và các mép cột của từng hàng để tính ô gộp ngang.
    let mut cells: Row = Vec::new();
    let mut paras: Vec<Para> = Vec::new();
    let mut table_rows: Vec<(Row, Vec<i16>)> = Vec::new();
    let mut para = Para::default();
    let mut code: Vec<bool> = Vec::new();
    let mut high: Option<u16> = None;
    let mut run: (usize, usize, Look, Option<u16>) = (1, 0, Look::default(), None);
    let mut in_table = false;
    for (u, at) in chars {
        if !(run.0 <= at && at < run.1) {
            let i = chpx.partition_point(|x| x.0 <= at);
            let (a, b, grp) = i.checked_sub(1).map_or((at, at + 1, &[][..]), |i| chpx[i]);
            let (mut l, mut sym) = (Look::default(), None);
            for (op, d) in sprms(grp) {
                match op {
                    0x0835 => l.bold = matches!(d[0], 1 | 0x81),
                    0x0836 => l.italic = matches!(d[0], 1 | 0x81),
                    0x2A3E => l.under = d[0] != 0,
                    0x6A09 => sym = u16_at(d, 2),
                    _ => {}
                }
            }
            run = if at < b { (a, b, l, sym) } else { (at, at + 1, Look::default(), None) };
        }
        let look = run.2;
        match u {
            0x13 => code.push(true),
            0x14 => {
                if let Some(x) = code.last_mut() {
                    *x = false;
                }
            }
            0x15 => {
                code.pop();
            }
            _ if code.contains(&true) => {}
            0x0D | 0x0C | 0x07 => {
                let props = sprms(format_at(&papx, at));
                let flag = |code: u16| props.iter().any(|(op, d)| *op == code && d[0] != 0);
                let inside = u == 0x07 || flag(0x2416);
                if u == 0x07 && flag(0x2417) {
                    // Dấu hết hàng, kèm mô tả các ô của hàng.
                    let def = props.iter().rev().find(|x| x.0 == 0xD608).map_or(&[][..], |x| x.1);
                    let n = def.first().map_or(0, |&x| x as usize);
                    let edges: Vec<i16> = (0..=n).filter_map(|i| u16_at(def, 1 + i * 2)).map(|x| x as i16).collect();
                    for (i, c) in cells.iter_mut().enumerate() {
                        c.goes_on = u16_at(def, 1 + (n + 1) * 2 + i * 20).is_some_and(|x| (x >> 5) & 3 == 1);
                    }
                    table_rows.push((std::mem::take(&mut cells), edges));
                    para = Para::default();
                    paras.clear();
                    in_table = true;
                    continue;
                }
                if !inside && in_table {
                    blocks.push(finish(&mut table_rows));
                    in_table = false;
                }
                let mut p = std::mem::take(&mut para);
                for (op, d) in &props {
                    match op {
                        0x2403 | 0x2461 => p.align = ["", "center", "right", "justify"].get(d[0] as usize).copied().unwrap_or(""),
                        0x460B => p.list = u16_at(d, 0).is_some_and(|x| x != 0),
                        _ => {}
                    }
                }
                match (u, inside) {
                    (0x07, _) => {
                        paras.push(p);
                        cells.push(Cell { paras: std::mem::take(&mut paras), span: 1, goes_on: false });
                    }
                    (_, true) => paras.push(p),
                    // Dấu ngắt trang không phải là một đoạn trống.
                    (0x0C, _) if p.is_empty() => {}
                    _ => blocks.push(Block::Para(p)),
                }
            }
            0x0B => para.push(look, "\n"),
            0x09 => para.push(look, "\u{a0}\u{a0} "),
            0x1E => para.push(look, "-"),
            0x28 if run.3.is_some() => para.push(look, &symbol(run.3.unwrap_or(0)).to_string()),
            u if u < 0x20 => {}
            u if (0xF000..=0xF0FF).contains(&u) => para.push(look, &symbol(u).to_string()),
            u if (0xD800..0xDC00).contains(&u) => high = Some(u),
            u => {
                let c = char_name(high.take(), u);
                para.push(look, c.encode_utf8(&mut [0; 4]));
            }
        }
    }
    if !table_rows.is_empty() {
        blocks.push(finish(&mut table_rows));
    }
    if !para.is_empty() {
        blocks.push(Block::Para(para));
    }
    Ok(blocks)
}

/// Ô rộng hơn các hàng khác thì gộp nhiều cột: đếm số mép cột nằm trong ô.
fn finish(rows: &mut Vec<(Row, Vec<i16>)>) -> Block {
    // Hai mép lệch nhau dưới 0,5 mm coi như một.
    let mut grid: Vec<i32> = Vec::new();
    for e in rows.iter().flat_map(|r| r.1.iter().map(|&x| i32::from(x))).collect::<BTreeSet<_>>() {
        if grid.last().map_or(true, |&l| e - l > 28) {
            grid.push(e);
        }
    }
    let index = |e: i16| grid.partition_point(|&g| g <= i32::from(e)).saturating_sub(1);
    Block::Table(
        std::mem::take(rows)
            .into_iter()
            .map(|(mut row, edges)| {
                for (i, c) in row.iter_mut().enumerate() {
                    if let (Some(&a), Some(&b)) = (edges.get(i), edges.get(i + 1)) {
                        c.span = index(b).saturating_sub(index(a)).max(1);
                    }
                }
                row
            })
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    const DOC: &[u8] = include_bytes!("../../../tests/de-cuong-mau.doc");
    const DOCX: &[u8] = include_bytes!("../../../tests/de-cuong-mau.docx");

    fn words(html: &str) -> String {
        let mut out = String::new();
        let mut tag = false;
        for c in html.replace("&nbsp;", " ").chars() {
            match c {
                '<' => tag = true,
                '>' => {
                    tag = false;
                    out.push(' ');
                }
                c if !tag => out.push(if c == '\u{a0}' { ' ' } else { c }),
                _ => {}
            }
        }
        out.split_whitespace().filter(|w| *w != "•").collect::<Vec<_>>().join(" ")
    }

    #[test]
    fn hai_dinh_dang_cho_cung_bang() {
        let (a, b) = (word_html(DOC).unwrap(), word_html(DOCX).unwrap());
        assert_eq!(words(&a), words(&b));
        for tag in ["<table", "<tr>", "<td"] {
            assert_eq!(a.matches(tag).count(), b.matches(tag).count(), "{tag}");
        }
        assert!(a.matches("<table").count() >= 2 && a.contains("NỘI DUNG ĐỀ MỤC &amp; THỜI KHÓA"));
    }

    #[test]
    fn file_hong_khong_lam_dung_chuong_trinh() {
        for i in (0..DOC.len()).step_by(37) {
            let mut x = DOC.to_vec();
            x[i] ^= 0xFF;
            let _ = word_html(&x);
        }
    }

    #[test]
    fn chu_trong_file_khong_thanh_the() {
        let mut out = String::new();
        Para { runs: vec![(Look { bold: true, ..Default::default() }, "<script>&".into())], ..Default::default() }.html(&mut out);
        assert_eq!(out, "<p><strong>&lt;script&gt;&amp;</strong></p>\n");
    }
}
