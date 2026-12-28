import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { DriveFile, Link } from "./core/engine";
import type { PageCells } from "./core/logbook";
import type { ClassRoom, Sheet } from "./core/types";

const inApp = "__TAURI_INTERNALS__" in window;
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

export interface Profile {
  lecturer: string;
}
export async function loadProfile(): Promise<Profile> {
  const x = JSON.parse(useDev ? (localStorage.profile ?? "{}") : await invoke<string>("load_profile"));
  return { lecturer: typeof x?.lecturer === "string" ? x.lecturer : "" };
}
export async function saveProfile(p: Profile): Promise<void> {
  if (useDev) return void (localStorage.profile = JSON.stringify(p));
  await invoke("save_profile", { json: JSON.stringify(p) });
}

export async function loadTemplate(): Promise<{ custom: boolean; sheet: Sheet }> {
  return useDev ? dev("template", "") : invoke("load_template");
}
/** null = quay về mẫu có sẵn. */
export async function setTemplate(file: File | null): Promise<void> {
  const bytes = file && Array.from(new Uint8Array(await file.arrayBuffer()));
  if (!useDev) await invoke("set_template", { bytes });
}
export async function saveLogbook(name: string, sheet: string, pages: PageCells[]): Promise<string | null> {
  return useDev ? dev("logbook", JSON.stringify({ name, sheet, pages })) : invoke("save_logbook", { name, sheet, pages });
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

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface Person {
  id: string;
  email: string;
  owner: boolean;
}
/** Google Drive. Khi chạy thử trong trình duyệt thì không có phần này. */
export const google = {
  status: async (): Promise<{ available: boolean; email: string | null }> => (useDev ? { available: false, email: null } : invoke("google_status")),
  signIn: () => invoke<string>("google_sign_in"),
  pick: (ids: string[]) => invoke<string[]>("google_pick", { ids }),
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
