import { describe, expect, it } from "vitest";
import { createClass, defaultRules, makeColumn } from "../src/core/classroom";
import { conflicts, decodeDoc, describe as say, emptyDoc, encodeDoc, flatten, merge, record, resolve, sameDoc, setDeviceName, show, unflatten, type Doc } from "../src/core/sync";
import type { ClassRoom } from "../src/core/types";

const LOCAL = { id: "lop-1", archived: false };
function sample(): ClassRoom {
  const col = makeColumn("Giữa kỳ", 30);
  const c = createClass({
    name: "Lớp", code: "IB404F", term: "HK1", columns: [makeColumn("Chuyên cần", 10, "attendance"), col],
    rules: { ...defaultRules(), bonusTargets: [{ columnId: col.id, rate: 0.5 }] },
    roster: { code: "", problems: [], students: ["3", "1", "2/x"].map((id) => ({ id, last: "Họ", first: `T${id}`, dob: "" })), sessions: [{ date: "2027-01-07", time: "13:00-15:00" }, { date: "2027-01-09", time: "13:00-15:00" }] },
  });
  c.id = LOCAL.id;
  c.marks[c.sessions[0].id] = { "3": "absent" };
  c.grades[col.id] = { "2/x": 8.5 };
  c.columns[1].lock = { at: "x", values: { "3": { score: 1, used: 0 } } };
  c.kind = "LEC";
  c.groups = [{ id: "n2", name: "Nhóm 2", topic: "L/C" }, { id: "n1", name: "Nhóm 1", leader: "3" }];
  c.students[0].group = "n1";
  c.columns[1].byGroup = true;
  c.groupGrades = { [col.id]: { n1: 7 } };
  c.teachers = 2;
  c.logbook = { subject: "TTQT", subjectCode: "IB 404", classCode: "F" };
  return c;
}

/** Một máy: lớp đang mở, bản ghi đồng bộ, đồng hồ riêng. */
class Mac {
  doc = emptyDoc();
  constructor(public name: string, public c: ClassRoom, public now = 1000) {}
  edit(f: (c: ClassRoom) => void) {
    this.now++;
    const next = JSON.parse(JSON.stringify(this.c));
    f(next);
    this.c = next;
  }
  sync(drive: { doc: Doc | null }, write = true) {
    this.doc = record(this.doc, this.c, this.name, this.now);
    if (drive.doc) {
      this.doc = merge(this.doc, decodeDoc(encodeDoc("x", drive.doc)).doc, this.name, this.now);
      this.c = unflatten(this.doc, LOCAL);
      this.doc = record(this.doc, this.c, this.name, this.now);
    }
    if (write && (!drive.doc || !sameDoc(this.doc, drive.doc))) drive.doc = this.doc;
  }
}
function pair() {
  const drive = { doc: null as Doc | null };
  const a = new Mac("A", sample());
  a.sync(drive);
  const b = new Mac("B", unflatten(drive.doc!, LOCAL), 1500);
  b.doc = drive.doc!;
  return { drive, a, b };
}
const settle = (drive: { doc: Doc | null }, ...macs: Mac[]) => { for (let i = 0; i < 3; i++) macs.forEach((m) => m.sync(drive)); };

describe("đồng bộ", () => {
  it("tách rồi ghép lại không đổi gì", () => {
    const c = sample();
    const doc = record(emptyDoc(), c, "A", 1);
    expect(unflatten(doc, LOCAL)).toEqual(c);
    expect(record(doc, c, "A", 2)).toBe(doc);
    expect([...flatten(c).keys()]).toContain("student/2%2Fx/first");
  });

  it("gộp thay đổi ở các chỗ khác nhau, không báo trùng", () => {
    const { drive, a, b } = pair();
    const [s1, s2] = a.c.sessions;
    a.edit((c) => void (c.marks[s1.id]["1"] = "late"));
    b.edit((c) => { c.marks[s2.id] = { "3": "absent" }; c.sessions[1].taken = true; delete c.marks[s1.id]["3"]; });
    settle(drive, a, b);
    expect(a.c).toEqual(b.c);
    expect(a.c.marks).toEqual({ [s1.id]: { "1": "late" }, [s2.id]: { "3": "absent" } });
    expect(conflicts(a.doc)).toEqual([]);
  });

  it("cùng sửa một điểm: cả hai máy đều thấy chỗ trùng, chọn một lần là xong", () => {
    const { drive, a, b } = pair();
    const g = a.c.columns[1].id;
    a.edit((c) => void (c.grades[g]["1"] = 7));
    b.edit((c) => void (c.grades[g]["1"] = 9));
    settle(drive, a, b);
    expect(a.c).toEqual(b.c);
    for (const m of [a, b]) expect(conflicts(m.doc)).toHaveLength(1);
    const x = conflicts(a.doc)[0];
    expect([a.c.grades[g]["1"], x.other, x.otherBy]).toEqual([9, 7, "A"]);
    expect(say(a.c, x.key)).toBe("Giữa kỳ, Họ T1");
    expect(show("mark/x/y", null)).toBe("Có mặt");
    a.doc = resolve(a.doc, x, true, "A", ++a.now);
    a.c = unflatten(a.doc, LOCAL);
    settle(drive, a, b);
    for (const m of [a, b]) expect([m.c.grades[g]["1"], conflicts(m.doc)]).toEqual([7, []]);
  });

  it("sửa sau khi đã thấy bản của người kia thì không phải trùng, dù đồng hồ chạy chậm", () => {
    const { drive, a, b } = pair();
    b.edit((c) => void (c.sessions[0].room = "301"));
    settle(drive, b, a);
    a.now = 1; // đồng hồ máy A sai
    a.edit((c) => void (c.sessions[0].room = "302"));
    settle(drive, a, b);
    expect([a.c.sessions[0].room, b.c.sessions[0].room, conflicts(b.doc)]).toEqual(["302", "302", []]);
  });

  it("xoá buổi trong khi người kia đang điểm danh buổi đó: giữ buổi và điểm danh", () => {
    for (const flip of [false, true]) {
      const { drive, a, b } = pair();
      const id = a.c.sessions[1].id;
      a.edit((c) => void c.sessions.splice(1, 1));
      b.edit((c) => { c.marks[id] = { "3": "late" }; c.sessions[1].taken = true; });
      settle(drive, ...(flip ? [b, a] : [a, b]));
      expect(a.c).toEqual(b.c);
      expect(a.c.sessions).toHaveLength(2);
      expect(a.c.sessions[1]).toMatchObject({ id, taken: true, date: "2027-01-09" });
      expect(a.c.marks[id]).toEqual({ "3": "late" });
      expect(conflicts(a.doc)).toEqual([]);
      // Xoá lại khi không ai đang sửa thì mất thật.
      a.edit((c) => { c.sessions.splice(1, 1); delete c.marks[id]; });
      settle(drive, a, b);
      expect([a.c.sessions.length, b.c.sessions.length]).toEqual([1, 1]);
    }
  });

  it("file trên Drive bị người kia ghi đè: lần đồng bộ sau tự bù lại", () => {
    const { drive, a, b } = pair();
    const before = drive.doc;
    a.edit((c) => void (c.sessions[0].room = "A1"));
    b.edit((c) => void (c.sessions[1].room = "B1"));
    a.sync(drive);
    drive.doc = before; // B đã đọc file trước khi A ghi, rồi ghi đè lên bản của A
    b.sync(drive);
    settle(drive, a, b);
    expect(a.c).toEqual(b.c);
    expect(a.c.sessions.map((s) => s.room)).toEqual(["A1", "B1"]);
  });

  it("từ chối file lạ, file hỏng và file của bản mới hơn", () => {
    expect(() => decodeDoc("{")).toThrow("bị hỏng");
    expect(() => decodeDoc("{}")).toThrow("không phải");
    expect(() => decodeDoc(encodeDoc("x", emptyDoc()).replace('"formatVersion":2', '"formatVersion":3'))).toThrow("cập nhật");
    const d = setDeviceName(emptyDoc(), "A", "a@x", 1);
    expect(setDeviceName(d, "A", "a@x", 2)).toBe(d);
    expect(decodeDoc(encodeDoc("x", d)).doc).toEqual(d);
  });

  it("ba máy sửa ngẫu nhiên, đôi khi ghi đè nhau: cuối cùng luôn giống nhau và không mất điểm danh", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 60; round++) {
      const { drive, a, b } = pair();
      const d = new Mac("C", unflatten(drive.doc!, LOCAL), 900);
      d.doc = drive.doc!;
      const macs = [a, b, d];
      for (let i = 0; i < 25; i++) {
        const m = macs[rnd(3)];
        const stale = drive.doc;
        m.edit((c) => {
          const s = c.sessions[rnd(c.sessions.length || 1)];
          const k = rnd(8);
          if (k === 0 && c.sessions.length > 1) { c.sessions = c.sessions.filter((x) => x !== s); delete c.marks[s.id]; }
          else if (k === 1) c.sessions.push({ id: `n${i}${m.name}`, date: `2027-02-${10 + rnd(18)}`, time: "", taken: false });
          else if (k === 2 && s) s.room = `P${rnd(3)}`;
          else if (k === 3) c.students.reverse();
          else if (k === 4) c.bonuses.push({ id: `b${i}${m.name}`, studentId: "1", sessionId: null, points: 1, reason: "" });
          else if (k === 5 && c.columns.length) c.grades[c.columns[rnd(c.columns.length)].id] = { "1": rnd(10) };
          else if (s) (c.marks[s.id] ??= {})[["1", "3"][rnd(2)]] = (["absent", "late", "excused"] as const)[rnd(3)];
        });
        if (rnd(2)) m.sync(drive);
        if (rnd(6) === 0) drive.doc = stale;
      }
      const bonuses = new Set(macs.flatMap((m) => m.c.bonuses.map((x) => x.id)));
      settle(drive, ...macs);
      const text = macs.map((m) => JSON.stringify(m.c));
      expect(text[1]).toEqual(text[0]);
      expect(text[2]).toEqual(text[0]);
      expect(a.c.bonuses).toHaveLength(bonuses.size);
      const stable = drive.doc;
      settle(drive, ...macs);
      expect(drive.doc).toBe(stable);
    }
    // Máy dựng của GitHub có lúc chậm hơn nhiều lần.
  }, 60_000);
});
