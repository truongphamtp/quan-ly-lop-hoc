/** Đồng bộ các lớp với Google Drive. Phần gọi mạng và lưu file được truyền vào để thử nghiệm được. */
import { conflicts, decodeDoc, emptyDoc, encodeDoc, flatten, merge, record, resolve, sameDoc, setDeviceName, unflatten, type Conflict, type Doc } from "./sync";
import type { ClassRoom } from "./types";
import { newId } from "./util";

export interface DriveFile {
  id: string;
  name: string;
  md5: string;
  trashed: boolean;
  owned: boolean;
  owner: string;
  classId: string;
  created: string;
}

/** Thông tin đồng bộ của một lớp, lưu trên máy này. */
export interface Link {
  classId: string;
  name: string;
  /** Tài khoản và file trên Drive. fileId rỗng = chưa có. */
  account: string;
  fileId: string;
  owned: boolean;
  owner: string;
  /** Nội dung file ở lần đồng bộ gần nhất. */
  md5: string;
  device: string;
  doc: Doc;
  /** Còn thay đổi chưa đưa lên Drive. */
  dirty: boolean;
  /** Người dùng đã xoá lớp khỏi máy này, không tự tải về lại. */
  hidden?: boolean;
}

export interface Deps {
  list(): Promise<DriveFile[]>;
  info(id: string): Promise<DriveFile>;
  read(id: string): Promise<string>;
  create(name: string, classId: string, data: string): Promise<DriveFile>;
  write(id: string, data: string): Promise<DriveFile>;
  saveLink(l: Link): Promise<void>;
  classes(): ClassRoom[];
  /** Đưa lớp vào ứng dụng (thêm mới hoặc thay bản đang mở) và chờ lưu xong xuống máy. */
  apply(c: ClassRoom): Promise<void>;
  /** Chờ các thay đổi đang lưu dở. Ném lỗi nếu không lưu được. */
  saved(): Promise<void>;
  now(): number;
}

const NOT_SHARED = "Tài khoản đang đăng nhập chưa được chia sẻ lớp này.";
const equal = (a: ClassRoom, b: ClassRoom) => {
  const x = flatten(a);
  const y = flatten(b);
  return x.size === y.size && [...x].every(([k, v]) => JSON.stringify(v) === JSON.stringify(y.get(k)));
};

export class Syncer {
  links = new Map<string, Link>();
  errors = new Map<string, string>();
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private deps: Deps, links: Link[]) {
    for (const l of links) this.links.set(l.classId, l);
  }

  /** Mọi thao tác chạy lần lượt để không có hai lượt đồng bộ chồng lên nhau. */
  private serial<T>(f: () => Promise<T>): Promise<T> {
    const next = this.queue.then(f, f);
    this.queue = next.catch(() => {});
    return next;
  }

  private fresh = (classId: string, account: string): Link => ({
    classId, account, name: "", fileId: "", owned: true, owner: account, md5: "", device: newId(), doc: emptyDoc(), dirty: true,
  });

  run(account: string) {
    return this.serial(async () => {
      const files = await this.deps.list();
      this.errors.clear();
      const byClass = new Map<string, DriveFile>();
      // Lớp được chia sẻ được ưu tiên hơn bản riêng; nếu lỡ có hai file thì mọi máy cùng chọn file cũ nhất.
      for (const f of files) {
        const old = byClass.get(f.classId);
        if (!old || (old.owned && !f.owned)) byClass.set(f.classId, f);
      }
      const local = this.deps.classes().map((c) => c.id);
      const missing = [...byClass.keys()].filter((id) => !local.includes(id) && !this.links.get(id)?.hidden);
      for (const id of [...local, ...missing]) {
        try {
          await this.one(id, account, byClass.get(id));
        } catch (e) {
          this.errors.set(id, e instanceof Error ? e.message : String(e));
        }
      }
    });
  }

  /** Nhận file người dùng vừa chọn trong trang của Google. Trả về mã lớp. */
  open(account: string, fileId: string) {
    return this.serial(async () => {
      const file = await this.deps.info(fileId);
      const { classId } = decodeDoc(await this.deps.read(fileId));
      const l = this.links.get(classId);
      if (l?.hidden) this.links.set(classId, { ...l, hidden: false });
      await this.one(classId, account, { ...file, classId });
      return classId;
    });
  }

  private async one(id: string, account: string, found?: DriveFile) {
    let l = this.links.get(id) ?? this.fresh(id, account);
    if (l.account !== account) l = { ...l, account, fileId: "", md5: "", dirty: true };
    let file = found;
    if (!file && l.fileId) {
      file = await this.deps.info(l.fileId);
      if (file.trashed) throw new Error("File của lớp đang nằm trong thùng rác của Google Drive. Khôi phục file đó để tiếp tục đồng bộ.");
    }
    if (file && file.id !== l.fileId) l = { ...l, fileId: file.id, md5: "", dirty: true };
    if (file) l = { ...l, owned: file.owned, owner: file.owner };
    else if (!l.owned) throw new Error(NOT_SHARED);

    let remote: Doc | null = null;
    if (file && file.md5 !== l.md5) {
      const got = decodeDoc(await this.deps.read(file.id));
      if (got.classId !== id) throw new Error("File trên Google Drive thuộc về một lớp khác.");
      remote = got.doc;
      // Dữ liệu trên máy này cũ hơn chính nó trên Drive (vừa khôi phục máy): dùng danh tính mới để không trùng số thứ tự.
      if ((remote.seen[l.device] ?? 0) > (l.doc.seen[l.device] ?? 0)) l = { ...l, device: newId() };
    }

    // Từ đây tới lúc áp dụng không chờ gì, để không bỏ sót thao tác người dùng vừa làm.
    const now = this.deps.now();
    const mine = this.deps.classes().find((c) => c.id === id);
    if (!mine && !remote) throw new Error("Không đọc được lớp trên Google Drive.");
    const before = l.doc;
    // Lớp chưa có trên máy: bắt đầu từ bản trên Drive, không coi các mục thiếu là đã xoá.
    let doc = mine ? record(before, mine, l.device, now) : emptyDoc();
    let applied: Promise<void> = Promise.resolve();
    if (remote) {
      doc = merge(doc, remote, l.device, now);
      const next = unflatten(doc, { id, archived: mine?.archived ?? false });
      doc = record(doc, next, l.device, now);
      if (!mine || !equal(mine, next)) applied = this.deps.apply(next);
    }
    doc = setDeviceName(doc, l.device, account, now);
    const dirty = remote ? !sameDoc(doc, remote) : l.dirty || doc !== before;
    const name = this.deps.classes().find((c) => c.id === id)?.name ?? l.name;
    l = { ...l, doc, dirty, name, hidden: false, md5: file && remote ? file.md5 : l.md5 };
    const changed = this.links.get(id)?.doc !== doc || this.links.get(id)?.md5 !== l.md5 || this.links.get(id)?.fileId !== l.fileId;
    this.links.set(id, l);
    if (!changed && !dirty) return;

    // Lớp phải nằm trên máy trước, rồi mới tới thông tin đồng bộ: nếu tắt giữa chừng, lần sau vẫn không bị hiểu nhầm là đã xoá.
    await applied;
    await this.deps.saved();
    await this.deps.saveLink(l);
    if (!dirty) return;
    const data = encodeDoc(id, doc);
    const code = this.deps.classes().find((c) => c.id === id)?.code;
    const up = l.fileId ? await this.deps.write(l.fileId, data) : await this.deps.create(`${[code, name].filter(Boolean).join(" - ") || id}.json`, id, data);
    const latest = { ...this.links.get(id)!, fileId: up.id, md5: up.md5, dirty: false };
    this.links.set(id, latest);
    await this.deps.saveLink(latest);
  }

  /** Người dùng xoá lớp khỏi máy này. */
  hide(classId: string, name: string, account: string) {
    return this.serial(async () => {
      const l = { ...(this.links.get(classId) ?? this.fresh(classId, account)), name, hidden: true };
      // Bỏ bản ghi đồng bộ: nếu mở lại, lớp được lấy nguyên từ Drive.
      l.doc = emptyDoc();
      l.device = newId();
      l.md5 = "";
      this.links.set(classId, l);
      await this.deps.saveLink(l);
    });
  }

  conflicts = (classId: string): Conflict[] => conflicts(this.links.get(classId)?.doc ?? emptyDoc());

  choose(classId: string, x: Conflict, takeOther: boolean) {
    return this.serial(async () => {
      const l = this.links.get(classId);
      const mine = this.deps.classes().find((c) => c.id === classId);
      if (!l || !mine) return;
      const now = this.deps.now();
      const doc = resolve(record(l.doc, mine, l.device, now), x, takeOther, l.device, now);
      const next = unflatten(doc, mine);
      const applied = equal(mine, next) ? this.deps.saved() : this.deps.apply(next);
      const latest = { ...l, doc: record(doc, next, l.device, now), dirty: true };
      this.links.set(classId, latest);
      await applied;
      await this.deps.saveLink(latest);
    });
  }
}
