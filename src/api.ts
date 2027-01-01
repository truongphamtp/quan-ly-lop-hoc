import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { DriveFile, Link } from "./core/engine";
import type { PageCells } from "./core/logbook";
import type { FormJob, Teacher, TermInfo } from "./core/statement";
import type { ClassRoom, Sheet } from "./core/types";

const inApp = "__TAURI_INTERNALS__" in window;
/** Bản cho điện thoại, máy tính bảng Android. */
export const android = /Android/.test(navigator.userAgent);
const useDev = import.meta.env.DEV && !inApp;
const KEY = "class:";

async function dev(path: string, body: BodyInit) {
  const r = await fetch(`/dev-api/${path}`, { method: "POST", body });
  if (!r.ok) throw await r.text();
  return r.json();
}

export async function loadClasses(): Promise<string[]> {
  if (useDev) return Object.keys(localStorage).filter((k) => k.startsWith(KEY)).map((k) => localStorage[k]);
  return invoke("load_classes");
}

export async function saveClass(c: ClassRoom): Promise<void> {
  const json = JSON.stringify(c);
  if (useDev) return void (localStorage[KEY + c.id] = json);
  await invoke("save_class", { id: c.id, json });
}

export async function deleteClass(id: string): Promise<void> {
  if (useDev) return void localStorage.removeItem(KEY + id);
  await invoke("delete_class", { id });
}

export async function listBackups(id: string): Promise<[number, string][]> {
  return useDev ? [] : invoke("list_backups", { id });
}

export async function readSheet(file: File): Promise<Sheet> {
  const buf = await file.arrayBuffer();
  if (useDev) return dev("read", buf);
  return invoke("read_sheet", { bytes: Array.from(new Uint8Array(buf)) });
}

/** Trả về đường dẫn các file đã lưu, hoặc null nếu người dùng huỷ. */
export async function saveSheets(files: { name: string; sheet: Sheet }[]): Promise<string[] | null> {
  return useDev ? dev("write", JSON.stringify(files)) : invoke("save_sheets", { files });
}

export async function saveText(name: string, text: string): Promise<string | null> {
  return useDev ? name : invoke("save_text", { name, text });
}

/** Thông tin giảng viên và phần đã nhập cho phiếu kê từng học kỳ. Chỉ nằm trên máy này. */
export interface Profile extends Teacher {
  statements: Record<string, TermInfo>;
}
const NO_ONE: Teacher = { lecturer: "", gvCode: "", degree: "", position: "", phone: "", contract: "", school: "", faculty: "" };
export async function loadProfile(): Promise<Profile> {
  const x = JSON.parse(useDev ? (localStorage.profile ?? "{}") : await invoke<string>("load_profile"));
  return { ...NO_ONE, statements: {}, ...x };
}
let writing: Promise<unknown> = Promise.resolve();
/** Chỉ đổi các mục được đưa vào. Ghi lần lượt để hai lần ghi gần nhau không đè mất của nhau. */
export function saveProfile(patch: (p: Profile) => void): Promise<void> {
  const next = writing.then(async () => {
    const p = await loadProfile();
    patch(p);
    const json = JSON.stringify(p);
    if (useDev) localStorage.profile = json;
    else await invoke("save_profile", { json });
  });
  writing = next.catch(() => {});
  return next;
}

export type Form = "logbook" | "statement";
export async function loadTemplate(form: Form): Promise<{ custom: boolean; sheets: Sheet[] }> {
  return useDev ? dev(`template/${form}`, "") : invoke("load_template", { form });
}
/** null = quay về mẫu có sẵn. */
export async function setTemplate(form: Form, file: File | null): Promise<void> {
  const bytes = file && Array.from(new Uint8Array(await file.arrayBuffer()));
  if (!useDev) await invoke("set_template", { form, bytes });
}
export async function readWorkbook(file: File): Promise<Sheet[]> {
  const buf = await file.arrayBuffer();
  return useDev ? dev("read-all", buf) : invoke("read_workbook", { bytes: Array.from(new Uint8Array(buf)) });
}
/** Các đoạn văn của file Word (.doc, .docx). */
export async function readWord(file: File): Promise<string[]> {
  const buf = await file.arrayBuffer();
  return useDev ? dev("word", buf) : invoke("read_word", { bytes: Array.from(new Uint8Array(buf)) });
}
/** File Word thành HTML đơn giản, đã mã hoá mọi chữ nên hiển thị được an toàn. */
export async function wordHtml(file: File): Promise<string> {
  return invoke("word_html", { bytes: Array.from(new Uint8Array(await file.arrayBuffer())) });
}
/** Giữ lại đề cương cũ trên MyDTU trước khi thay. Trả về đường dẫn file. */
export const keepSyllabus = (name: string, html: string): Promise<string> => invoke("keep_syllabus", { name, html });
export async function saveForm(form: Form, name: string, sheets: ({ sheet: string; pages: PageCells[] } | FormJob)[]): Promise<string | null> {
  return useDev ? dev(`form/${form}`, JSON.stringify({ name, sheets })) : invoke("save_form", { form, name, sheets });
}

export const reveal = async (path: string) => {
  if (!useDev) await invoke("reveal", { path });
};

/** Nhận nội dung các file .qll được mở từ Finder, kể cả file làm ứng dụng khởi động. */
export function onOpenedFiles(cb: (texts: string[]) => void, fail: (e: unknown) => void): () => void {
  if (useDev) return () => {};
  const take = () => invoke<string[]>("take_opened").then((t) => void (t.length && cb(t)), fail);
  const stop = listen("opened-files", take);
  stop.then(take, fail);
  return () => void stop.then((f) => f());
}

export const sheetBytes = (sheet: Sheet): Promise<number[]> => invoke("sheet_bytes", { sheet });

/** File tải về trong cửa sổ MyDTU. */
const toFile = (x: { name: string; bytes: number[] }) => new File([new Uint8Array(x.bytes)], x.name);
interface DevPortal {
  open: (page: string | null) => Promise<void>;
  run: (js: string) => Promise<string>;
  files: () => Promise<{ name: string; bytes: number[] }[]>;
}
const devPortal = () => (useDev ? (window as unknown as { __mydtu?: DevPortal }).__mydtu : undefined);
/** Cửa sổ MyDTU, chỉ có trên máy tính. Người dùng tự đăng nhập; ứng dụng chỉ đọc trang đang mở. */
export const mydtu = {
  available: !android && (inApp || !!devPortal()),
  open: async (page: string | null = null): Promise<void> => devPortal()?.open(page) ?? invoke("mydtu_open", { page }),
  run: async (js: string): Promise<string> => devPortal()?.run(js) ?? invoke("mydtu_run", { js }),
  files: async (): Promise<File[]> => (await (devPortal()?.files() ?? invoke<{ name: string; bytes: number[] }[]>("mydtu_files"))).map(toFile),
  back: async (): Promise<void> => void (devPortal() || (await invoke("mydtu_back"))),
  close: async (): Promise<void> => void (devPortal() || (await invoke("mydtu_close"))),
};

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface Person {
  id: string;
  email: string;
  owner: boolean;
}
/** Android: giữ ứng dụng hoạt động trong lúc trình duyệt đang mở trang của Google (MainActivity.kt). */
const awake = async <T>(job: Promise<T>): Promise<T> => {
  const w = window as unknown as { AndroidSignIn?: { start: () => boolean; stop: () => void } };
  w.AndroidSignIn?.start();
  try {
    return await job;
  } finally {
    w.AndroidSignIn?.stop();
  }
};

interface Signed {
  email: string;
  mail: boolean;
}
export interface SendResult {
  sent: boolean;
  unsure: boolean;
  stop: boolean;
  error: string;
}
const base64 = (f: File) =>
  new Promise<string>((done, fail) => {
    const r = new FileReader();
    r.onload = () => done(String(r.result).replace(/^[^,]*,?/, ""));
    r.onerror = () => fail(new Error(`Không đọc được file ${f.name}. Hãy đính kèm lại.`));
    r.readAsDataURL(f);
  });
export const mail = {
  /** File đính kèm dùng chung cho các thư gửi sau đó. */
  files: async (files: File[]): Promise<void> => invoke("mail_files", { files: await Promise.all(files.map(async (f) => ({ name: f.name, mime: f.type, data: await base64(f) }))) }),
  send: (m: { name: string; email: string; subject: string; body: string; html: string }): Promise<SendResult> => invoke("mail_send", { mail: m }),
};

/** Google Drive. Khi chạy thử trong trình duyệt thì không có phần này. */
export const google = {
  status: async (): Promise<{ available: boolean; email: string | null; mail: boolean }> => (useDev ? { available: false, email: null, mail: false } : invoke("google_status")),
  signIn: () => awake(invoke<Signed>("google_sign_in")),
  /** Xin thêm quyền gửi thư; chưa đăng nhập thì đăng nhập luôn. */
  allowMail: () => awake(invoke<Signed>("google_allow_mail")),
  pick: (ids: string[]) => awake(invoke<string[]>("google_pick", { ids })),
  cancel: () => invoke<void>("google_cancel"),
  signOut: () => invoke<void>("google_sign_out"),
  list: () => invoke<DriveFile[]>("drive_list"),
  info: (id: string) => invoke<DriveFile>("drive_info", { id }),
  read: (id: string) => invoke<string>("drive_read", { id }),
  create: (name: string, classId: string, data: string) => invoke<DriveFile>("drive_create", { name, classId, data }),
  write: (id: string, data: string) => invoke<DriveFile>("drive_write", { id, data }),
  people: (id: string) => invoke<Person[]>("drive_people", { id }),
  share: (id: string, email: string, message: string) => invoke<void>("drive_share", { id, email, message }),
  unshare: (id: string, person: string) => invoke<void>("drive_unshare", { id, person }),
  links: async (): Promise<string[]> => (useDev ? [] : invoke("load_links")),
  saveLink: async (l: Link): Promise<void> => {
    if (!useDev) await invoke("save_link", { id: l.classId, json: JSON.stringify(l) });
  },
};
