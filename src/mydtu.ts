/** Điều khiển cửa sổ MyDTU: mở từng trang người dùng xem được rồi đọc. Không bao giờ bấm nút ghi, xoá hay điểm danh. */
import { mydtu, readSheet, sheetBytes } from "./api";
import { parseTemplate, type Template } from "./core/export";
import type { Sheet } from "./core/types";
import { compact, PlaceBook, type GradeLink, type GradePage, readDate, readItem, tidyCode, type CalendarItem, type DateOption, type Fetched } from "./core/mydtu";
import { parseRoster } from "./core/roster";
import { syllabusFromPage, type Syllabus, type SyllabusPage } from "./core/syllabus";
import { parseTerm } from "./core/term";
import { baseName } from "./core/util";

const CALENDAR = "/sites/index.aspx?p=home_instructorcalendar&functionid=78";
// Trang này có sẵn mã của từng lớp trong liên kết.
const CLASSES = "/sites/index.aspx?p=home_syllabus_classbysemester&functionid=79";
const attendance = (id: string, semester: string) => `/sites/index.aspx?p=home_studentmanagement_attendancecheck&classid=${id}&semesterid=${semester}&view=1`;
const syllabus = (c: PortalClass) => `/sites/index.aspx?p=home_syllabus_gradingrule&classid=${c.classId}&semesterid=${c.semesterId}`;

export interface PortalClass {
  code: string;
  name: string;
  classId: string;
  semesterId: string;
}

interface Option {
  value: string;
  text: string;
  on: boolean;
}
interface Page {
  signedIn: boolean;
  page: string;
  classId: string;
  semesterId: string;
  /** Phần vừa yêu cầu đổi vẫn chưa được trang vẽ lại. */
  stale: boolean;
  week: string;
  items: CalendarItem[];
  titles: string[];
  className: string;
  /** Ô soạn đề cương đã có trên trang. */
  editor: boolean;
  dates: DateOption[] | null;
  /** Trang danh sách ghi đã hết hạn nhập đề cương. */
  syllabusClosed: boolean;
  years: Option[];
  semesters: Option[];
  rows: { cells: string[]; classId: string; semesterId: string }[] | null;
}

/** Chạy bên trong trang MyDTU, nên không được dùng gì ở ngoài hàm. */
function readPage(): Page | null {
  if (document.readyState === "loading") return null;
  const w = window as unknown as Record<string, unknown>;
  const query = new URLSearchParams(location.search.toLowerCase());
  const el = <T extends Element>(end: string) => document.querySelector<T>(`[id$="${end}"]`);
  const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  const options = (end: string) => Array.from(el<HTMLSelectElement>(end)?.options ?? []).map((o) => ({ value: o.value, text: clean(o.text), on: o.selected }));
  const two = (n: number) => String(n).padStart(2, "0");
  const day = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  const hour = (d: Date) => `${two(d.getHours())}:${two(d.getMinutes())}`;

  const items: CalendarItem[] = [];
  const box = document.querySelector(".RadScheduler, [id$='_RadScheduler1']");
  if (box) {
    try {
      const all = (w.$find as (id: string) => { get_appointments(): { get_count(): number; getAppointment(i: number): Record<string, () => unknown> } })(box.id).get_appointments();
      for (let i = 0; i < all.get_count(); i++) {
        const a = all.getAppointment(i);
        const [from, to] = [a.get_start() as Date, a.get_end() as Date];
        items.push({ id: String(a.get_id()), subject: clean(String(a.get_subject())), date: day(from), time: `${hour(from)}-${hour(to)}` });
      }
    } catch {
      items.length = 0;
      // Thư viện lịch của trang chưa sẵn sàng hoặc đã đổi: đọc dữ liệu nằm trong HTML.
      for (const s of Array.from(document.scripts)) {
        const m = (s.textContent ?? "").match(/"appointments":("(?:\\.|[^"\\])*")/);
        if (!m) continue;
        items.length = 0;
        for (const x of JSON.parse(JSON.parse(m[1])) as { id: unknown; subject: string; start: string; end: string }[])
          items.push({ id: String(x.id), subject: clean(x.subject), date: x.start.slice(0, 10).replace(/\//g, "-"), time: `${x.start.slice(11, 16)}-${x.end.slice(11, 16)}` });
      }
    }
  }
  const dates = document.querySelector<HTMLSelectElement>("#ddlScheduleTeachingDate");
  const list = document.querySelector("[id$='_UpdatePanelListOfClassBySemester'] table.tb-chinhsualich");
  return {
    signedIn: !/signin/i.test(location.pathname),
    page: query.get("p") ?? "",
    classId: query.get("classid") ?? "",
    semesterId: query.get("semesterid") ?? "",
    stale: !!document.querySelector("[data-qllh]"),
    week: clean(document.querySelector(".rsHeader h2")?.textContent),
    items,
    titles: Array.from(document.querySelectorAll(".rsApt[title]")).map((x) => clean(x.getAttribute("title"))),
    editor: !!el("fckNoiDung"),
    className: clean(el("_lblClassName")?.textContent),
    dates: dates && dates.options.length > 1 ? Array.from(dates.options).slice(1).map((o) => ({ text: clean(o.text), facility: o.getAttribute("data") ?? "" })) : null,
    syllabusClosed: /Hết hạn nhập Đề cương/i.test(document.body.textContent ?? "") && !/Hạn nhập Đề cương bắt đầu/i.test(document.body.textContent ?? ""),
    years: options("_cboNamHoc"),
    semesters: options("_cboHocKy"),
    rows: list && Array.from(list.querySelectorAll("tbody tr")).filter((r) => r.children.length > 2).map((r) => ({
      cells: Array.from(r.children).map((x) => clean(x.textContent)),
      classId: r.innerHTML.match(/classid=(\d+)/i)?.[1] ?? "",
      semesterId: r.innerHTML.match(/semesterid=(\d+)/i)?.[1] ?? "",
    })),
  };
}

/** Chạy bên trong trang "Nhập Đề cương": chỉ đọc ô soạn thảo, không gửi biểu mẫu. */
function readSyllabusPage(): SyllabusPage | null {
  const box = document.querySelector<HTMLTextAreaElement>('textarea[id$="fckNoiDung"]');
  if (!box || document.readyState === "loading") return null;
  const BLOCK = /^(P|DIV|LI|UL|OL|H[1-6]|TABLE|TR|TD|TH|BLOCKQUOTE|PRE)$/;
  const textOf = (root: Node) => {
    const out = [""];
    const walk = (n: Node) => {
      if (n.nodeType === 3) out[out.length - 1] += (n.nodeValue ?? "").replace(/\s+/g, " ");
      if (n.nodeType !== 1 && n !== root) return;
      const tag = (n as Element).tagName ?? "";
      if (/^(SCRIPT|STYLE)$/.test(tag)) return;
      if (tag === "BR" || BLOCK.test(tag)) out.push("");
      n.childNodes.forEach(walk);
      if (tag === "TD" || tag === "TH") out.push("\u0007");
      if (BLOCK.test(tag)) out.push("");
    };
    root.childNodes.forEach(walk);
    return out.map((x) => (x === "\u0007" ? x : x.replace(/\s+/g, " ").trim())).filter((x) => x);
  };
  // DOMParser không tải ảnh, không chạy mã trong đề cương.
  const doc = new DOMParser().parseFromString(box.value, "text/html");
  const NAMES: [string, string][] = [["ChuyenCan", "Chuyên cần"], ["PhatBieuThaoLuan", "Phát biểu, thảo luận"], ["KiemTraThuongKy", "Kiểm tra thường kỳ"], ["BaiTapVeNha", "Bài tập về nhà"], ["ThucHanhThucTe", "Thực hành"], ["KiemTraGiuaKy", "Giữa kỳ"], ["DoAnCaNhan", "Đồ án cá nhân"], ["DoAnNhom", "Đồ án nhóm"], ["KiemTraCuoiKy", "Cuối kỳ"]];
  return {
    lines: textOf(doc.body),
    tables: Array.from(doc.querySelectorAll("table")).filter((t) => !t.querySelector("table")).map((t) => Array.from(t.rows).map((r) => Array.from(r.cells).map((c) => textOf(c)))),
    weights: NAMES.map(([id, name]) => ({ name, weight: Number((document.querySelector<HTMLInputElement>(`[id$="_txt${id}"]`)?.value ?? "").replace(",", ".").replace("%", "")) || 0 })).filter((x) => x.weight > 0),
    approved: !!document.querySelector<HTMLInputElement>('[id$="cheApproved"]')?.checked,
  };
}

type Act = { week: "next" | "prev" | "show" } | { pick: "year" | "semester"; value: string } | { download: "attendance" | "students" };

/** Chạy bên trong trang MyDTU. Chỉ gồm các thao tác xem: đổi tuần, chọn học kỳ, tải danh sách. */
function act(a: Act): boolean {
  const mark = (e: Element | null) => e?.setAttribute("data-qllh", "1");
  const el = <T extends HTMLElement>(end: string) => document.querySelector<T>(`[id$="${end}"]`);
  if ("week" in a) {
    const link = document.querySelector<HTMLElement>({ next: "a.rsNextDay", prev: "a.rsPrevDay", show: "a.rsHeaderWeek" }[a.week]);
    if (!link) return false;
    mark(document.querySelector(".rsHeader h2"));
    link.click();
    return true;
  }
  if ("download" in a) {
    const b = el(a.download === "attendance" ? "_btnDownloadListAttendanceCheck" : "_btnDownload");
    b?.click();
    return !!b;
  }
  const s = el<HTMLSelectElement>(a.pick === "year" ? "_cboNamHoc" : "_cboHocKy");
  if (!s) return false;
  mark(document.querySelector("[id$='_UpdatePanelListOfClassBySemester'] table.tb-chinhsualich"));
  s.value = a.value;
  s.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

const percentile = (c: PortalClass) => `/sites/index.aspx?p=home_syllabus_grading_percentile&classid=${c.classId}&semesterid=${c.semesterId}`;

/** Chạy bên trong trang Quy tắc tính điểm: liên kết tới trang nhập điểm của từng cột. */
function readGradeLinks(): GradeLink[] | null {
  if (document.readyState !== "complete") return null;
  const clean = (s: string | null) => (s ?? "").replace(/\s+/g, " ").trim();
  return Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="home_syllabus_schoolworklist"]')).map((a) => {
    const row = a.closest("tr");
    // Hàng chứa nhiều liên kết là hàng của cả lớp, chữ trong đó không nói lên cột nào.
    const single = row && row.querySelectorAll('a[href*="home_syllabus_schoolworklist"]').length === 1;
    return { href: a.href, texts: [clean(a.textContent), clean(a.title), ...(single ? Array.from(row.children).map((x) => clean(x.textContent)) : [])].filter((x) => x) };
  });
}

/** Chạy bên trong trang nhập điểm. Chỉ đọc bảng điểm và trạng thái nút, không đọc ô mật khẩu. */
function readGradePage(): GradePage | null {
  if (document.readyState !== "complete") return null;
  const query = new URLSearchParams(location.search.toLowerCase());
  const send = document.querySelector<HTMLInputElement>('[id$="_btnSend"]');
  const file = document.querySelector<HTMLInputElement>('input[type="file"][id$="_hpfSalary"]');
  const score = (v: string) => (v.trim() && !isNaN(Number(v.replace(",", "."))) ? Number(v.replace(",", ".")) : null);
  const rows: GradePage["rows"] = [];
  document.querySelectorAll<HTMLInputElement>('input[id*="txtDiem"]').forEach((x) => {
    if (!/txtDiem\d+$/.test(x.id)) return;
    const id = Array.from(x.closest("tr")?.children ?? []).map((c) => (c.textContent ?? "").trim()).find((t) => /^\d{8,14}$/.test(t));
    if (id) rows.push({ id, score: score(x.value) });
  });
  return {
    page: query.get("p") ?? "",
    classId: query.get("classid") ?? "",
    open: !!send && !send.disabled && !!file && !file.disabled,
    deadline: ((document.body.textContent ?? "").replace(/\s+/g, " ").match(/(Đã hết hạn nhập Điểm|Chưa đến hạn Nhập điểm|Hạn nhập Điểm)(\s*\([^)]*\))?/i)?.[0] ?? "").trim(),
    rows,
    attached: !!file?.hasAttribute("data-qllh-cho"),
  };
}

/** Chạy bên trong trang nhập điểm: tải file mẫu của cột. */
function getTemplate(): boolean {
  const b = document.querySelector<HTMLElement>('[id$="_btnDownload"]');
  b?.click();
  return !!b;
}

/**
 * Chạy bên trong trang nhập điểm: gắn file vào ô chọn file rồi dừng.
 * Không bấm "Upload Điểm" và không đụng tới hộp mật khẩu: đó là việc của người dùng.
 */
function attach(name: string, base64: string, note: string): boolean {
  const file = document.querySelector<HTMLInputElement>('input[type="file"][id$="_hpfSalary"]');
  const send = document.querySelector<HTMLElement>('[id$="_btnSend"]');
  if (!file || !send) return false;
  const bytes = Uint8Array.from(atob(base64), (x) => x.charCodeAt(0));
  const box = new DataTransfer();
  box.items.add(new File([bytes], name, { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  file.files = box.files;
  if (file.files?.length !== 1 || file.files[0].size !== bytes.length) return false;
  file.dispatchEvent(new Event("change", { bubbles: true }));
  file.setAttribute("data-qllh-cho", "1");
  const tip = document.createElement("div");
  tip.textContent = note;
  tip.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:9000;padding:12px 18px;background:#1f5f5b;color:#fff;font:15px sans-serif;text-align:center";
  document.body.appendChild(tip);
  send.style.outline = "3px solid #1f5f5b";
  send.scrollIntoView({ block: "center" });
  return true;
}

export const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function call<T>(f: (...a: never[]) => T, ...args: unknown[]): Promise<T | null> {
  const out = JSON.parse(await mydtu.run(`(function(){try{return JSON.stringify((${f})(${args.map((x) => JSON.stringify(x)).join(",")}))}catch(e){return "null"}})()`));
  return (typeof out === "string" ? JSON.parse(out) : out) as T | null;
}

export const look = () => call(readPage);

const range = (x: Page) => (x.week.match(/\d{1,2}\/\d{1,2}\/\d{4}/g) ?? []).map((d) => d.split("/").reverse().map((n) => n.padStart(2, "0")).join("-"));
/** Các buổi thuộc tuần đang hiện; dữ liệu của tuần trước có thể còn sót. */
const inWeek = (p: Page) => {
  const [a, b] = range(p);
  return p.items.filter((x) => x.date >= a && x.date <= b);
};
const complete = (p: Page) => range(p).length === 2 && inWeek(p).length >= p.titles.length;

export class Stopped extends Error {}
export class SignedOut extends Error {
  constructor() {
    super("MyDTU đã hết phiên đăng nhập. Hãy đăng nhập lại trong cửa sổ MyDTU rồi thử lại.");
  }
}

/** Một lượt lấy dữ liệu; người dùng bấm dừng thì `stopped` thành true. */
export class Visit {
  stopped = false;
  /** Đề cương, file nhập điểm người dùng tự tải trong lúc ứng dụng đang đọc; không được bỏ mất. */
  extra: File[] = [];
  /** Hạn nhập đề cương đã qua, biết được sau khi mở danh sách lớp. */
  syllabusClosed = false;
  constructor(private say: (text: string) => void) {}

  private async until(ok: (p: Page) => boolean, what: string, seconds = 30): Promise<Page> {
    const end = Date.now() + seconds * 1000;
    while (Date.now() < end) {
      if (this.stopped) throw new Stopped("Đã dừng.");
      const p = await look();
      if (p && !p.signedIn) throw new SignedOut();
      if (p && !p.stale && ok(p)) return p;
      await pause(300);
    }
    throw new Error(`MyDTU không trả về ${what}. Trang có thể đang chậm hoặc đã thay đổi.`);
  }
  private async do(a: Act) {
    // Giãn cách giữa các lần yêu cầu, như người dùng tự bấm.
    await pause(400);
    return call(act, a);
  }

  /** Các lớp của giảng viên trong một học kỳ. */
  async classes(term: string): Promise<PortalClass[]> {
    this.say("Đang mở danh sách lớp…");
    const t = parseTerm(term);
    await mydtu.open(CLASSES);
    let p = await this.until((x) => x.page.endsWith("classbysemester") && x.years.length > 1, "danh sách năm học");
    const year = p.years.find((x) => x.text.replace(/\s/g, "").includes(t.year));
    if (!year) throw new Error(`MyDTU chưa có năm học ${t.year}.`);
    const semester = (x: Page) => x.semesters.find((o) => parseTerm(o.text).semester === t.semester);
    if (!year.on) await this.do({ pick: "year", value: year.value });
    p = await this.until((x) => x.years.some((y) => y.on && y.value === year.value) && !!semester(x), "học kỳ đã chọn");
    const s = semester(p)!;
    if (!s.on) await this.do({ pick: "semester", value: s.value });
    p = await this.until((x) => x.semesters.some((y) => y.on && y.value === s.value) && !!x.rows, "danh sách lớp");
    this.syllabusClosed = p.syllabusClosed;
    const found = p.rows!.map((r) => ({ code: tidyCode(r.cells[0]), name: r.cells[1] ?? "", classId: r.classId, semesterId: r.semesterId || s.value }));
    if (found.length && found.every((x) => x.classId)) return found;

    // Bảng không kèm mã lớp: lấy từ các buổi trên Lịch dạy.
    this.say("Đang tìm mã lớp trên Lịch dạy…");
    await mydtu.open(CALENDAR);
    p = await this.until((x) => x.page.endsWith("instructorcalendar") && !!x.week, "lịch dạy");
    const ids = new Map<string, string>();
    for (let n = 0; ; n++) {
      for (const x of p.items.map(readItem)) if (x.classId) ids.set(x.code, x.classId);
      if (n >= 4 || found.every((x) => x.classId || ids.has(compact(x.code)))) break;
      p = await this.step("next");
    }
    return found.map((x) => ({ ...x, classId: x.classId || (ids.get(compact(x.code)) ?? "") }));
  }

  private async step(way: "next" | "prev") {
    await this.do({ week: way });
    const p = await this.until((x) => !!x.week, "lịch dạy của tuần");
    return this.settled(p);
  }
  /** Khung tuần mới hiện trước, dữ liệu nạp sau: chờ đến khi số buổi đọc được khớp với số ô trên lưới. */
  private async settled(p: Page) {
    for (let i = 0; i < 12 && !(complete(p) && (p.titles.length || i > 1)); i++) {
      await pause(350);
      p = await this.until((x) => !!x.week, "lịch dạy của tuần");
    }
    return p;
  }

  /** Danh sách sinh viên và ngày học của một lớp. */
  async one(c: PortalClass): Promise<Fetched> {
    this.say(`Đang lấy danh sách lớp ${c.code}…`);
    this.sort(await mydtu.files()); // danh sách lớp cũ còn sót thì bỏ
    await mydtu.open(attendance(c.classId, c.semesterId));
    await this.until((x) => x.page.endsWith("attendancecheck") && x.classId === c.classId && !!x.className, `lớp ${c.code}`);
    // Ngày dạy được trang tải sau; lớp chưa có lịch thì ô này trống mãi, nên không coi là lỗi.
    const p = await this.until((x) => !!x.dates, "ngày dạy", 10).catch((e) => {
      if (e instanceof Stopped || e instanceof SignedOut) throw e;
      return null;
    });
    const dates = (p?.dates ?? []).map(readDate).filter((x) => x !== null);
    let problem = "";
    for (const which of ["attendance", "students"] as const) {
      if (!(await this.do({ download: which }))) continue;
      const file = await this.file();
      if (!file) continue;
      try {
        const roster = parseRoster(await readSheet(file), file.name);
        if (!roster.sessions.length) roster.sessions = dates.map(({ date, time }) => ({ date, time }));
        return { code: c.code, name: c.name, roster: { ...roster, code: c.code }, dates };
      } catch (e) {
        problem = ` ${baseName(file.name)}: ${e instanceof Error ? e.message : e}`;
      }
    }
    throw new Error(`Không tải được danh sách sinh viên của lớp ${c.code}.${problem}`);
  }
  /** Cất file khác sang `extra`, trả về file danh sách lớp. */
  private sort(files: File[]): File | undefined {
    const other = (f: File) => /\.docx?$|^CLASS[_ ]/i.test(f.name);
    this.extra.push(...files.filter(other));
    return files.filter((f) => !other(f)).pop();
  }
  /** Đề cương nằm ngay trên trang của lớp, không phải file. Lớp chưa nhập đề cương thì trả về null. */
  async syllabus(c: PortalClass): Promise<{ syllabus: Syllabus; approved: boolean } | null> {
    this.say(`Đang đọc đề cương lớp ${c.code}…`);
    await mydtu.open(syllabus(c));
    await this.until((x) => x.page.endsWith("syllabus_gradingrule") && x.classId === c.classId && x.editor, `đề cương lớp ${c.code}`);
    const p = await call(readSyllabusPage);
    const s = p && syllabusFromPage(p, c.code, c.name);
    return s ? { syllabus: s, approved: p.approved } : null;
  }
  /** Các cột điểm của lớp trên MyDTU. */
  async gradeLinks(c: PortalClass): Promise<GradeLink[]> {
    this.say(`Đang mở các cột điểm của lớp ${c.code}…`);
    await mydtu.open(percentile(c));
    await this.until((x) => x.page.endsWith("grading_percentile") && x.classId === c.classId, `cột điểm lớp ${c.code}`);
    return (await this.poll(async () => call(readGradeLinks), 15)) ?? [];
  }
  /** Mở trang nhập điểm của một cột. */
  async gradePage(c: PortalClass, l: GradeLink): Promise<GradePage> {
    await mydtu.open(l.href);
    await this.until((x) => x.page.endsWith("schoolworklist") && x.classId === c.classId, "trang nhập điểm");
    const p = await this.poll(async () => {
      const g = await call(readGradePage);
      return g?.page.endsWith("schoolworklist") && g.classId === c.classId && !g.attached ? g : null;
    }, 20);
    if (!p) throw new Error("MyDTU không mở được trang nhập điểm.");
    return p;
  }
  /** File mẫu của cột đang mở. */
  async template(): Promise<Template> {
    this.extra.push(...(await mydtu.files()));
    await pause(400);
    if (!(await call(getTemplate))) throw new Error("Trang không có nút tải file mẫu.");
    const f = await this.poll(async () => (await mydtu.files()).find((x) => /\.xlsx?$/i.test(x.name)) ?? null, 25);
    if (!f) throw new Error("MyDTU không trả về file mẫu.");
    return parseTemplate(await readSheet(f), f.name);
  }
  /** Gắn file vào trang nhập điểm rồi chờ người dùng tự bấm Upload Điểm. Trả về trang sau khi đã gửi. */
  async submit(c: PortalClass, l: GradeLink, name: string, sheet: Sheet, note: string, skipped: () => boolean): Promise<GradePage | null> {
    const p = await this.gradePage(c, l);
    if (!p.open) throw new Error(p.deadline || "Nút Upload Điểm đang tắt.");
    const bytes = await sheetBytes(sheet);
    if (!(await call(attach, name, btoa(bytes.map((b) => String.fromCharCode(b)).join("")), note))) throw new Error("Không gắn được file vào trang nhập điểm.");
    await mydtu.open();
    // Người dùng xem lại và gõ mật khẩu nên không đặt giới hạn thời gian.
    for (;;) {
      if (this.stopped) throw new Stopped("Đã dừng.");
      if (skipped()) return null;
      const now = await call(readGradePage);
      if (now && !now.attached) break;
      await pause(700);
    }
    // Tải lại trang để đọc đúng điểm đã lưu, không phải điểm trang vừa hiện.
    await pause(800);
    return this.gradePage(c, l);
  }
  private async poll<T>(get: () => Promise<T | null>, seconds: number): Promise<T | null> {
    for (const end = Date.now() + seconds * 1000; Date.now() < end; await pause(350)) {
      if (this.stopped) throw new Stopped("Đã dừng.");
      const x = await get();
      if (x) return x;
    }
    return null;
  }
  private async file() {
    for (let i = 0; i < 60; i++) {
      if (this.stopped) throw new Stopped("Đã dừng.");
      const f = this.sort(await mydtu.files());
      if (f) return f;
      await pause(400);
    }
    return null;
  }

  /** Xem lịch dạy của mọi tuần có buổi học. */
  async places(list: Fetched[]): Promise<PlaceBook> {
    const book = new PlaceBook(list);
    if (!book.missing().length) return book;
    this.say("Đang đọc phòng và cơ sở trên Lịch dạy…");
    await mydtu.open(CALENDAR);
    let p = await this.until((x) => x.page.endsWith("instructorcalendar") && !!x.week, "lịch dạy");
    if (range(p).length !== 2) {
      await this.do({ week: "show" });
      p = await this.until((x) => range(x).length === 2, "lịch theo tuần");
    }
    p = await this.settled(p);
    const learn = () => {
      const [a, b] = range(p);
      if (complete(p)) return book.learn(inWeek(p), [a, b]);
      book.learn(inWeek(p));
      book.learnTitles(p.titles, a, b);
    };
    learn();
    const [start, stop] = range(p);
    for (const way of ["next", "prev"] as const) {
      // Quay lại tuần xuất phát trước khi đi ngược về các tuần đã qua.
      const wanted = () => book.missing().filter((d) => (way === "next" ? d > stop : d < start));
      for (let n = 0; n < 60 && wanted().length; n++) {
        const w = wanted();
        const [a, b] = range(p);
        if (way === "next" ? a > w[w.length - 1] : b < w[0]) break;
        p = await this.step(way);
        learn();
        this.say(`Đang đọc phòng và cơ sở, tuần ${range(p)[0]?.split("-").reverse().join("/") ?? ""}…`);
      }
    }
    return book;
  }
}
