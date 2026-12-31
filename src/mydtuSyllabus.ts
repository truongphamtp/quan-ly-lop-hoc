/** Nhập đề cương lên MyDTU. Chỉ thêm và cập nhật; không xoá, không dùng ô "Sao chép cho Lớp" (chép ngay khi chọn). */
import { mydtu } from "./api";
import { bare, WEIGHTS, wordsOf, type Draft, type Lesson, type OnPage, type Plan, type Weights } from "./core/syllabusUpload";
import { call, look, pause, SignedOut, Stopped, type PortalClass, type Visit } from "./mydtu";

const PAGES = { main: "gradingrule", lessons: "content", clos: "inputcourselearningoutcome_v2", conts: "inputgroupcontent_v2" } as const;
type Kind = keyof typeof PAGES;
const address = (k: Kind, c: PortalClass) => `/sites/index.aspx?p=home_syllabus_${PAGES[k]}&classid=${c.classId}&semesterid=${c.semesterId}`;

interface Form {
  page: string;
  classId: string;
  ready: boolean;
  /** Đã bấm lưu nhưng trang chưa vẽ lại. */
  sent: boolean;
  approved: boolean;
  /** Dòng "Lưu ý: Đề cương đã được duyệt" hiện trên cả trang bài giảng. */
  rule: string;
  weights: Weights;
  html: string;
  text: string;
  /** Các dòng đang có: CLO, CONT là tên; bài giảng là ngày. */
  rows: string[];
  /** Mã kế tiếp trang điền sẵn, ví dụ CLO-…-04. */
  next: string;
}

/** Mọi hàm từ đây đến `fillLesson` chạy bên trong trang MyDTU, nên không được dùng gì ở ngoài hàm. */
function readForm(ids: string[]): Form | null {
  if (document.readyState !== "complete") return null;
  const P = "ctl00_PlaceHolderContentArea_ctl00_ctl01_";
  const el = <T extends HTMLElement>(id: string) => document.getElementById(P + id) as T | null;
  const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  const query = new URLSearchParams(location.search.toLowerCase());
  const page = (query.get("p") ?? "").replace("home_syllabus_", "");
  const html = el<HTMLTextAreaElement>("fckNoiDung")?.value ?? "";
  const rows: string[] = [];
  document.querySelectorAll("tr").forEach((r) => {
    const cells = Array.from(r.children).map((x) => clean(x.textContent));
    if (page === "content") {
      const d = cells[0]?.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
      if (d && cells.some((x) => /^bài giảng$/i.test(x))) rows.push(`${d[3]}-${d[2].padStart(2, "0")}-${d[1].padStart(2, "0")}`);
    } else if (r.querySelector(":scope > td > .cloMota")) rows.push(cells[2] ?? "");
  });
  const button = el("btnThemMoi") ?? el("btnCapNhat");
  return {
    page,
    classId: query.get("classid") ?? "",
    ready: !!button,
    sent: !!document.querySelector("[data-qllh-gui]"),
    approved: !!el<HTMLInputElement>("cheApproved")?.checked || /Lưu ý:\s*Đề cương đã được duyệt/i.test(document.body.textContent ?? ""),
    rule: el<HTMLSelectElement>("cboQuyTac")?.value ?? "",
    weights: Object.fromEntries(ids.map((id) => [id, Number((el<HTMLInputElement>(`txt${id}`)?.value ?? "").replace(",", ".").replace("%", "")) || 0])),
    html,
    text: new DOMParser().parseFromString(html, "text/html").body.textContent ?? "",
    rows,
    next: el<HTMLInputElement>("txtMaCLO")?.value ?? el<HTMLInputElement>("txtKyHieu")?.value ?? "",
  };
}

function pickRule(value: string): boolean {
  const s = document.getElementById("ctl00_PlaceHolderContentArea_ctl00_ctl01_cboQuyTac") as HTMLSelectElement | null;
  if (!s || s.disabled || !Array.from(s.options).some((o) => o.value === value)) return false;
  s.setAttribute("data-qllh-gui", "1");
  s.value = value;
  s.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

/** Điền tỷ lệ và đưa nội dung vào trình soạn thảo. Trả về ô nào trang không nhận. */
function fillMain(weights: Record<string, number>, html: string): string {
  const P = "ctl00_PlaceHolderContentArea_ctl00_ctl01_";
  const box = (id: string) => document.getElementById(`${P}txt${id}`) as HTMLInputElement | null;
  const value = (id: string) => Number(box(id)?.value.replace(",", ".").replace("%", "")) || 0;
  // Giảm trước, tăng sau, để tổng không lúc nào vượt mức trang cho phép.
  for (const [id, v] of Object.entries(weights).sort((a, b) => a[1] - value(a[0]) - (b[1] - value(b[0])))) {
    const x = box(id);
    if (!x) {
      if (v) return `Trang không có ô ${id}.`;
      continue;
    }
    if (value(id) === v) continue;
    if (x.disabled || x.readOnly) return "Ô tỷ lệ điểm đang bị khoá.";
    x.value = String(v);
    x.dispatchEvent(new Event("change", { bubbles: true }));
  }
  if (Object.entries(weights).some(([id, v]) => box(id) && value(id) !== v)) return "MyDTU không nhận tỷ lệ điểm này.";
  const editor = (window as unknown as { CKEDITOR?: { instances: Record<string, { status: string; setData(s: string, o: { callback(): void }): void }> } }).CKEDITOR?.instances[`${P}fckNoiDung`];
  if (editor?.status !== "ready") return "wait";
  editor.setData(html, { callback: () => document.body.setAttribute("data-qllh-nap", "1") });
  return "";
}

/** Đã điền xong thì bấm nút lưu của trang. `button` chỉ là nút thêm hoặc cập nhật. */
function press(button: "btnThemMoi" | "btnCapNhat", hasText: boolean): "sent" | "wait" | "none" {
  const P = "ctl00_PlaceHolderContentArea_ctl00_ctl01_";
  type Editor = { updateElement(): void };
  const w = window as unknown as { CKEDITOR?: { instances: Record<string, Editor> }; confirm: (s?: string) => boolean };
  const editor = w.CKEDITOR?.instances[`${P}fckNoiDung`];
  if (hasText) {
    // Trình soạn thảo nạp xong sau một nhịp; bấm sớm sẽ lưu lại nội dung cũ.
    if (!editor || !document.body.hasAttribute("data-qllh-nap")) return "wait";
    editor.updateElement();
  }
  const b = document.getElementById(P + button) as HTMLInputElement | null;
  if (!b || b.disabled) return "none";
  const ask = w.confirm;
  // Người dùng đã xác nhận trong ứng dụng; chỉ trả lời thay đúng câu hỏi này.
  w.confirm = (s?: string) => (/^\s*bạn có muốn cập nhật không\s*\??\s*$/i.test(s ?? "") ? true : ask.call(window, s));
  b.setAttribute("data-qllh-gui", "1");
  b.click();
  w.confirm = ask;
  return "sent";
}

function fillRow(kind: "clos" | "conts", name: string): boolean {
  const x = document.getElementById(`ctl00_PlaceHolderContentArea_ctl00_ctl01_${kind === "clos" ? "txtMoTaCLO" : "txtTenChuDe"}`) as HTMLInputElement | null;
  if (!x || x.disabled) return false;
  x.value = name;
  x.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

/** Chọn ngày bằng cách bấm nút của trang, vì trang ghi thêm ô ẩn khi bấm. */
function fillLesson(date: string, name: string, html: string): string {
  const P = "ctl00_PlaceHolderContentArea_ctl00_ctl01_";
  const kind = document.getElementById(`${P}cboLoaiDeCuong`) as HTMLSelectElement | null;
  const id = document.getElementById(`${P}hidId`) as HTMLInputElement | null;
  if ((kind && kind.value !== "0") || (id && id.value !== "-1")) return "Trang không ở chế độ thêm bài giảng.";
  const [y, m, d] = date.split("-").map(Number);
  const radio = Array.from(document.querySelectorAll<HTMLInputElement>('input[name="cheNgayGiang"]')).find((x) => {
    const t = (x.getAttribute("onclick") ?? "").match(/GetListDate\(\s*['"]\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    return !!t && !x.disabled && Number(t[1]) === m && Number(t[2]) === d && Number(t[3]) === y;
  });
  if (!radio) return "MyDTU không cho chọn ngày này.";
  const title = document.getElementById(`${P}txtTenMucBaiGiang`) as HTMLInputElement | null;
  if (!title || title.disabled) return "Ô tên bài giảng đang bị khoá.";
  const editor = (window as unknown as { CKEDITOR?: { instances: Record<string, { status: string; setData(s: string, o: { callback(): void }): void }> } }).CKEDITOR?.instances[`${P}fckNoiDung`];
  if (editor?.status !== "ready") return "wait";
  radio.click();
  title.value = name;
  title.dispatchEvent(new Event("change", { bubbles: true }));
  editor.setData(html, { callback: () => document.body.setAttribute("data-qllh-nap", "1") });
  return "";
}

const IDS = WEIGHTS.map((w) => w.id as string);
const paragraphs = (t: string) => t.split("\n").map((l) => `<p>${l.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</p>`).join("");

export class SyllabusWriter {
  constructor(private v: Visit, private say: (t: string) => void) {}

  private async wait<T>(get: () => Promise<T | null | false>, seconds: number, what: string): Promise<T> {
    for (const end = Date.now() + seconds * 1000; Date.now() < end; await pause(300)) {
      if (this.v.stopped) throw new Stopped("Đã dừng.");
      const x = await get();
      if (x) return x;
    }
    throw new Error(what);
  }

  private async open(k: Kind, c: PortalClass): Promise<Form> {
    if (!/^[1-9]\d*$/.test(c.semesterId) || !/^[1-9]\d*$/.test(c.classId)) throw new Error("MyDTU chưa cho biết mã lớp hoặc mã học kỳ.");
    // Rời trang cũ trước, để không đọc nhầm trang vừa lưu xong mà trình duyệt chưa kịp chuyển.
    await mydtu.open(`${address(k, c)}&_=${Date.now()}`);
    await pause(300);
    return this.settled(k, c);
  }
  /** Chờ trang sẵn sàng. Danh sách CONT nạp sau khi trang mở, nên phải khớp với mã kế tiếp mà trang điền sẵn. */
  private async settled(k: Kind, c: PortalClass): Promise<Form> {
    let last = -1;
    return this.wait(async () => {
      const f = await call(readForm, IDS);
      if (!f || f.page !== PAGES[k] || f.classId !== c.classId || f.sent || !f.ready) {
        const p = await look();
        if (p && !p.signedIn) throw new SignedOut();
        return null;
      }
      if (k !== "clos" && k !== "conts") return f;
      const n = Number(f.next.match(/-(\d+)\s*$/)?.[1] ?? NaN);
      const same = f.rows.length === last;
      last = f.rows.length;
      return same && (isNaN(n) || n === 1 || f.rows.length > 0) ? f : null;
    }, 30, `MyDTU không mở được trang đề cương của lớp ${c.code}.`);
  }

  /** Đọc những gì lớp đang có. Không thay đổi gì trên trang. */
  async read(c: PortalClass): Promise<OnPage> {
    this.say(`Đang xem đề cương lớp ${c.code}…`);
    const m = await this.open("main", c);
    const base = { approved: m.approved, rule: m.rule, weights: m.weights, html: m.html, text: m.text };
    if (m.approved) return { ...base, clos: [], conts: [], lessons: [] };
    const clos = (await this.open("clos", c)).rows;
    const conts = (await this.open("conts", c)).rows;
    return { ...base, clos, conts, lessons: (await this.open("lessons", c)).rows };
  }

  /** Lưu theo kế hoạch đã duyệt. Sau mỗi lần lưu đều mở lại trang để đối chiếu; thấy lệch thì dừng. */
  async write(c: PortalClass, d: Draft, plan: Plan, keep: (html: string) => Promise<void>) {
    if (plan.main) {
      this.say(`${c.code}: đang lưu tỷ lệ điểm và nội dung đề cương…`);
      let f = await this.fresh("main", c);
      if (f.html.trim()) await keep(f.html);
      if (f.rule === "0" || !f.rule) {
        if (!(await call(pickRule, "5"))) throw new Error("Không chọn được quy tắc tính điểm.");
        await pause(400);
        f = await this.settled("main", c);
      }
      if (f.rule !== "5") throw new Error("Lớp đang dùng quy tắc tính điểm khác của đại học, hãy tự nhập trên MyDTU.");
      await this.fill(() => call(fillMain, d.weights, d.html));
      await this.save("btnCapNhat", true);
      const after = await this.open("main", c);
      const wrong = IDS.filter((id) => after.weights[id] !== d.weights[id]);
      if (wrong.length) throw new Error("Tỷ lệ điểm trên MyDTU sau khi lưu chưa đúng. Hãy xem lại trang Nhập Đề cương.");
      if (bare(after.text) !== wordsOf(d.html)) throw new Error("Nội dung đề cương trên MyDTU sau khi lưu khác file Word. Hãy xem lại trang Nhập Đề cương.");
    }
    for (const k of ["clos", "conts"] as const) {
      for (const [i, name] of plan[k].entries()) {
        this.say(`${c.code}: đang thêm ${k === "clos" ? "CLO" : "CONT"} ${i + 1}/${plan[k].length}…`);
        const f = await this.fresh(k, c);
        if (f.rows.some((r) => bare(r) === bare(name))) continue;
        await this.fill(async () => ((await call(fillRow, k, name)) ? "" : "Trang không cho nhập."));
        await this.save("btnThemMoi", false);
        const after = await this.open(k, c);
        if (after.rows.length !== f.rows.length + 1 || !after.rows.some((r) => bare(r) === bare(name))) throw new Error(`MyDTU chưa ghi nhận “${name.slice(0, 60)}”.`);
      }
    }
    const failed: string[] = [];
    for (const [i, l] of plan.lessons.entries()) {
      this.say(`${c.code}: đang thêm bài giảng ${i + 1}/${plan.lessons.length}…`);
      if (!(await this.lesson(c, l))) failed.push(l.date);
    }
    return failed;
  }
  private async lesson(c: PortalClass, l: Lesson): Promise<boolean> {
    const f = await this.fresh("lessons", c);
    if (f.rows.includes(l.date)) return true;
    const html = paragraphs(l.text);
    let refused = false;
    await this.fill(async () => {
      const r = await call(fillLesson, l.date, l.name, html);
      refused = r === "MyDTU không cho chọn ngày này.";
      return refused ? "" : r;
    });
    if (refused) return false;
    await this.save("btnThemMoi", true);
    if (!(await this.open("lessons", c)).rows.includes(l.date)) throw new Error(`MyDTU chưa ghi nhận bài giảng ngày ${l.date.split("-").reverse().join("/")}.`);
    return true;
  }
  /** Mở trang để ghi: kiểm tra lại trạng thái duyệt ngay trước khi ghi. */
  private async fresh(k: Kind, c: PortalClass) {
    const f = await this.open(k, c);
    if (f.approved) throw new Error("Đề cương của lớp này vừa được duyệt nên ứng dụng không sửa.");
    return f;
  }
  private async fill(f: () => Promise<string | null>) {
    const r = await this.wait(async () => {
      const x = await f();
      return x === null || x === "wait" ? null : { x };
    }, 20, "Trình soạn thảo của MyDTU không sẵn sàng.");
    if (r.x) throw new Error(r.x);
  }
  private async save(button: "btnThemMoi" | "btnCapNhat", hasText: boolean) {
    if (this.v.stopped) throw new Stopped("Đã dừng.");
    const r = await this.wait(async () => {
      const x = await call(press, button, hasText);
      return x === "wait" ? null : (x ?? "sent"); // không rõ kết quả thì không bấm lại, để bước đối chiếu quyết định
    }, 15, "Nội dung chưa vào được trình soạn thảo của MyDTU.");
    if (r === "none") throw new Error("Nút lưu trên MyDTU đang tắt.");
    // Trang vẽ lại là đã gửi xong. Không thấy thì cũng thôi chờ: bước đối chiếu sẽ mở lại trang.
    for (const end = Date.now() + 20000; Date.now() < end; await pause(300)) {
      const f = await call(readForm, IDS);
      if (f && !f.sent) return;
    }
  }
}
