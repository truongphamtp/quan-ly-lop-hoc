/**
 * Trình bày thư. Dựng hoàn toàn từ phần chữ đã điền, nên thư tự viết, thư mẫu và thư xem lại đều ra cùng một dạng:
 * dòng viết hoa là tiêu đề mục, các dòng “- tên: giá trị” thành bảng, “- …” khác thành danh sách.
 * Ứng dụng đọc thư bỏ qua <style>, nên mọi kiểu dáng nằm ngay trên thẻ và khung dựng bằng bảng.
 */
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const INK = "#1d2624", DIM = "#5d6966", LINE = "#dfe4e0", ACCENT = "#1f5f5b", SOFT = "#e6f0ee";
const FONT = "font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

/** Chữ thường, có liên kết bấm được. */
const rich = (s: string) =>
  s.split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]])/).map((x, i) => (i % 2 ? `<a href="${esc(x)}" style="color:${ACCENT}">${esc(x)}</a>` : esc(x))).join("");
const small = (s: string) => `<span style="font-size:13px;font-weight:normal;color:${DIM}">${esc(s)}</span>`;

const ITEM = /^(\s*)[-+•]\s+(.*)$/;
const PAIR = /^(.+?):\s+(\S.*)$/;
const isHead = (s: string) => s.length <= 40 && /\p{L}{2}/u.test(s) && s === s.toUpperCase() && !/[.:,;!?]$/.test(s);

interface Row {
  name: string;
  value: string;
  sub: boolean;
  total: boolean;
}
function table(rows: Row[]) {
  const body = rows.map((r, i) => {
    // “Giữa kỳ (20%)” và “8,5/10, đã gồm 0,5 điểm cộng”: phần giải thích in nhỏ.
    const weight = r.name.match(/^(.*\S) \(([\d.,]+%)\)$/);
    const note = r.value.match(/^(.+?)(?:, (đã gồm .*)| \((.*)\))$/);
    const pad = r.sub ? "4px 14px 4px 30px" : "10px 14px";
    const top = i && !r.sub ? `border-top:1px solid ${LINE};` : "";
    const tone = r.total ? `background:${SOFT};color:${ACCENT};font-weight:bold;` : r.sub ? `color:${DIM};font-size:14px;` : "";
    const name = weight ? `${esc(weight[1])} ${small(weight[2])}` : esc(r.name);
    const main = note ? note[1] : r.value;
    const keep = main.length <= 17 ? `<span style="white-space:nowrap">${esc(main)}</span>` : esc(main);
    const value = note ? `${keep}<br>${small(note[2] ?? note[3])}` : keep;
    return `<tr><td style="${top}${tone}padding:${pad};vertical-align:top">${name}</td><td align="right" style="${top}${tone}padding:${pad};vertical-align:top;text-align:right;${r.sub ? "" : "font-weight:bold"}">${value}</td></tr>`;
  });
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${LINE};border-radius:8px;border-collapse:separate;margin:0 0 20px;font-size:15px;line-height:1.45">${body.join("")}</table>`;
}

function blocks(text: string): string {
  const lines = text.replace(/\r/g, "").split("\n");
  const out: string[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push(`<p style="margin:0 0 16px">${para.map(rich).join("<br>")}</p>`);
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) flush();
    else if (isHead(line.trim())) {
      flush();
      out.push(`<h2 style="margin:24px 0 10px;font-size:14px;letter-spacing:.5px;color:${ACCENT}">${esc(line.trim())}</h2>`);
    } else if (ITEM.test(line)) {
      flush();
      const items: RegExpMatchArray[] = [];
      for (; i < lines.length && ITEM.test(lines[i]); i++) items.push(lines[i].match(ITEM)!);
      const pairs = items.map((m) => m[2].match(PAIR));
      if (items.length > 1 && pairs.every(Boolean)) {
        const rows = items.map((m, k): Row => ({ name: pairs[k]![1], value: pairs[k]![2], sub: m[1].length > 0, total: false }));
        const total = /^Tổng/.test(lines[i] ?? "") ? lines[i].match(PAIR) : null;
        if (total) {
          rows.push({ name: total[1], value: total[2], sub: false, total: true });
          i++;
        }
        out.push(table(rows));
      } else out.push(`<ul style="margin:0 0 16px;padding-left:22px">${items.map((m) => `<li style="margin:0 0 4px">${rich(m[2])}</li>`).join("")}</ul>`);
      i--;
    } else para.push(line);
  }
  flush();
  return out.join("");
}

/** Phần thân thư, dùng cho cả xem trước và gửi. Mọi chữ đều đã được mã hoá. */
export function mailHtml(text: string, course: { name: string; code: string }): string {
  const code = course.code && course.code !== course.name ? `<div style="font-size:14px;color:#cfe3e0;margin-top:2px">Lớp ${esc(course.code)}</div>` : "";
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f5f4"><tr><td align="center" style="padding:20px 10px">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid ${LINE};border-radius:10px;border-collapse:separate;text-align:left;${FONT}">` +
    `<tr><td bgcolor="${ACCENT}" style="background:${ACCENT};border-radius:9px 9px 0 0;padding:18px 24px;color:#ffffff"><div style="font-size:18px;font-weight:bold;line-height:1.3">${esc(course.name)}</div>${code}</td></tr>` +
    `<tr><td style="padding:22px 24px 8px;font-size:15px;line-height:1.6;color:${INK}">${blocks(text)}</td></tr></table></td></tr></table>`
  );
}
