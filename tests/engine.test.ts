import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { createClass, defaultRules, makeColumn } from "../src/core/classroom";
import { Syncer, type Deps, type DriveFile, type Link } from "../src/core/engine";
import type { ClassRoom } from "../src/core/types";

/** Drive giả: mỗi file có chủ và danh sách người mở được. */
class FakeDrive {
  files: (DriveFile & { data: string; people: string[] })[] = [];
  writes = 0;
  view = (who: string, f: FakeDrive["files"][number]): DriveFile => ({ ...f, owned: f.owner === who });
  get(who: string, id: string) {
    const f = this.files.find((x) => x.id === id && x.people.includes(who));
    if (!f) throw "Không tìm thấy file";
    return f;
  }
}
const md5 = (s: string) => createHash("md5").update(s).digest("hex");
const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

class Mac {
  classes: ClassRoom[] = [];
  disk = { classes: [] as ClassRoom[], links: [] as Link[] };
  s: Syncer;
  offline = false;
  onRead: (() => void) | null = null;
  constructor(public who: string, public drive: FakeDrive) {
    this.s = this.boot();
  }
  boot() {
    this.classes = copy(this.disk.classes);
    const net = () => { if (this.offline) throw "Không kết nối được"; };
    const deps: Deps = {
      list: async () => (net(), this.drive.files.filter((f) => f.people.includes(this.who) && !f.trashed).map((f) => this.drive.view(this.who, f))),
      info: async (id) => (net(), this.drive.view(this.who, this.drive.get(this.who, id))),
      read: async (id) => { net(); const d = this.drive.get(this.who, id).data; this.onRead?.(); this.onRead = null; return d; },
      create: async (name, classId, data) => {
        net();
        const f = { id: `f${this.drive.files.length}`, name, md5: md5(data), trashed: false, owned: true, owner: this.who, classId, created: "", data, people: [this.who] };
        this.drive.files.push(f);
        this.drive.writes++;
        return this.drive.view(this.who, f);
      },
      write: async (id, data) => { net(); const f = this.drive.get(this.who, id); Object.assign(f, { data, md5: md5(data) }); this.drive.writes++; return this.drive.view(this.who, f); },
      saveLink: async (l) => { this.disk.links = [...this.disk.links.filter((x) => x.classId !== l.classId), copy(l)]; },
      classes: () => this.classes,
      apply: async (c) => { this.classes = [...this.classes.filter((x) => x.id !== c.id), c]; this.disk.classes = copy(this.classes); },
      saved: async () => { this.disk.classes = copy(this.classes); },
      now: () => Date.now(),
    };
    return (this.s = new Syncer(deps, copy(this.disk.links)));
  }
  edit(f: (c: ClassRoom) => void) { const c = copy(this.classes[0]); f(c); this.classes = [c, ...this.classes.slice(1)]; }
  async run() { await this.s.run(this.who); return [...this.s.errors.values()]; }
}
const lesson = () =>
  createClass({ name: "Lớp", code: "IB404F", term: "HK1", columns: [makeColumn("Giữa kỳ", 30)], rules: defaultRules(), roster: { code: "", problems: [], students: [{ id: "1", last: "A", first: "B", dob: "" }], sessions: [{ date: "2027-01-07", time: "" }, { date: "2027-01-09", time: "" }] } });

async function shared() {
  const d = new FakeDrive();
  const a = new Mac("a@x", d);
  const b = new Mac("b@x", d);
  a.classes = [lesson()];
  await a.run();
  d.files[0].people.push("b@x");
  const id = await b.s.open("b@x", d.files[0].id);
  expect(id).toBe(a.classes[0].id);
  return { d, a, b };
}

describe("đồng bộ với Drive", () => {
  it("chia sẻ lớp, hai bên sửa, cả hai nhận đủ; không có gì đổi thì không ghi lại", async () => {
    const { d, a, b } = await shared();
    expect(b.classes).toEqual(a.classes);
    a.edit((c) => void (c.sessions[0].room = "301"));
    b.edit((c) => void (c.sessions[1].room = "302"));
    for (let i = 0; i < 3; i++) { expect(await a.run()).toEqual([]); expect(await b.run()).toEqual([]); }
    expect(a.classes).toEqual(b.classes);
    expect(a.classes[0].sessions.map((s) => s.room)).toEqual(["301", "302"]);
    const n = d.writes;
    await a.run(); await b.run();
    expect(d.writes).toBe(n);
    expect(b.s.links.get(a.classes[0].id)).toMatchObject({ owned: false, owner: "a@x" });
  });

  it("máy thứ hai cùng tài khoản tự có lớp; lớp đã xoá trên máy không tự quay lại", async () => {
    const { d, a } = await shared();
    const a2 = new Mac("a@x", d);
    await a2.run();
    expect(a2.classes).toEqual(a.classes);
    const { id, name } = a2.classes[0];
    a2.classes = [];
    await a2.s.hide(id, name, "a@x");
    a2.boot();
    a2.classes = [];
    await a2.run();
    expect(a2.classes).toEqual([]);
    await a2.s.open("a@x", d.files[0].id);
    expect(a2.classes).toEqual(a.classes);
  });

  it("mất mạng vẫn sửa được, có mạng thì bù; tắt ứng dụng giữa chừng không mất gì", async () => {
    const { a, b } = await shared();
    a.offline = true;
    a.edit((c) => void (c.sessions[0].room = "301"));
    await expect(a.run()).rejects.toBe("Không kết nối được");
    await b.run();
    b.edit((c) => void (c.sessions[0].content = "Chương 1"));
    await b.run();
    a.disk.classes = copy(a.classes); // lớp đã lưu nhưng chưa kịp đồng bộ
    a.offline = false;
    a.boot();
    await a.run(); await b.run();
    expect(a.classes).toEqual(b.classes);
    expect(a.classes[0].sessions[0]).toMatchObject({ room: "301", content: "Chương 1" });
  });

  it("sửa đúng lúc đang tải về không bị ghi đè", async () => {
    const { a, b } = await shared();
    b.edit((c) => void (c.sessions[1].room = "B"));
    await b.run();
    a.onRead = () => a.edit((c) => void (c.sessions[0].room = "A"));
    await a.run(); await b.run();
    expect(a.classes).toEqual(b.classes);
    expect(a.classes[0].sessions.map((s) => s.room)).toEqual(["A", "B"]);
  });

  it("khôi phục máy từ bản cũ: không ghi đè dữ liệu mới trên Drive", async () => {
    const { a, b } = await shared();
    const old = copy(a.disk);
    a.edit((c) => void (c.sessions[0].room = "mới"));
    await a.run();
    a.disk = old;
    a.boot();
    a.edit((c) => void (c.sessions[1].room = "sau khôi phục"));
    await a.run(); await b.run();
    expect(a.classes).toEqual(b.classes);
    expect(a.classes[0].sessions.map((s) => s.room)).toEqual(["mới", "sau khôi phục"]);
  });

  it("bị thu hồi quyền, file vào thùng rác hoặc file hỏng: báo lỗi, không tạo hay ghi đè file", async () => {
    const { d, a, b } = await shared();
    d.files[0].people = ["a@x"];
    b.edit((c) => void (c.sessions[0].room = "x"));
    expect(await b.run()).toEqual(["Không tìm thấy file"]);
    expect(d.files).toHaveLength(1);
    d.files[0].data = "{hỏng";
    d.files[0].md5 = "khác";
    a.edit((c) => void (c.sessions[0].room = "y"));
    expect((await a.run())[0]).toContain("bị hỏng");
    expect(d.files[0].data).toBe("{hỏng");
    d.files[0].trashed = true;
    expect((await a.run())[0]).toContain("thùng rác");
    expect(d.files).toHaveLength(1);
  });

  it("chỗ trùng: chọn ở một máy là xong cả hai", async () => {
    const { a, b } = await shared();
    const id = a.classes[0].id;
    a.edit((c) => void (c.sessions[0].room = "A"));
    b.edit((c) => void (c.sessions[0].room = "B"));
    await a.run(); await b.run(); await a.run();
    expect([a.s.conflicts(id).length, b.s.conflicts(id).length]).toEqual([1, 1]);
    const kept = a.classes[0].sessions[0].room;
    await b.s.choose(id, b.s.conflicts(id)[0], true);
    await b.run(); await a.run();
    expect(a.classes).toEqual(b.classes);
    expect(a.classes[0].sessions[0].room).not.toBe(kept);
    expect([a.s.conflicts(id), b.s.conflicts(id)]).toEqual([[], []]);
  });
});
