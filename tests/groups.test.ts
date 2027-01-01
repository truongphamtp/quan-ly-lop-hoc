import { describe, expect, it } from "vitest";
import { createClass, defaultRules, makeColumn } from "../src/core/classroom";
import { addGroup, applyPasted, arrange, divide, groupSheet, dropOwn, groupsOf, membersOf, moveTo, ownGrades, parsePasted, removeGroup, setByGroup, setGrade, setGroupGrade, setShare } from "../src/core/groups";
import { gradeOf, scoreClass } from "../src/core/score";
import { gradebookSheet } from "../src/core/export";
import { buildRows } from "../src/core/statement";
import { conflicts, emptyDoc, encodeDoc, decodeDoc, merge, record, unflatten } from "../src/core/sync";

const NAMES = ["An", "Bình", "Chi", "Dũng", "Em"];
function sample() {
  const c = createClass({
    name: "L", code: "IB404F", term: "", columns: [makeColumn("Thu hoạch nhóm", 20), { ...makeColumn("Bài tập", 30, "average"), parts: [{ id: "p1", name: "Bài 1", weight: 1 }, { id: "p2", name: "Bài 2", weight: 1 }] }],
    rules: defaultRules(), roster: { code: "", problems: [], sessions: [], students: NAMES.map((first, i) => ({ id: `30${i}`, last: "Lê Văn", first, dob: "" })) },
  });
  return { c, x: c.columns[0], of: (i: number, input: { id: string; byGroup?: boolean } = c.columns[0]) => gradeOf(c, input, c.students[i]) };
}

describe("nhóm", () => {
  it("xếp theo nhóm: theo thứ tự nhóm, trong nhóm giữ STT, người chưa có nhóm ở cuối", () => {
    const { c } = sample();
    const [a, b] = [addGroup(c), addGroup(c)];
    moveTo(c, ["300", "303"], b.id);
    moveTo(c, ["304", "302"], a.id);
    const ids = (o: "stt" | "nhom") => arrange(c, o, c.students, (s) => s).map((s) => s.id);
    expect(ids("nhom")).toEqual(["302", "304", "300", "303", "301"]);
    expect(ids("stt")).toEqual(["300", "301", "302", "303", "304"]);
  });

  it("chia ngẫu nhiên: mọi người đúng một nhóm, các nhóm hơn kém nhau nhiều nhất một người", () => {
    for (let count = 1; count <= 7; count++) {
      const { c } = sample();
      divide(c, c.students.map((s) => s.id), count);
      const sizes = groupsOf(c).map((g) => membersOf(c, g.id).length);
      expect(sizes.reduce((a, b) => a + b)).toBe(5);
      expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
      expect(sizes).toHaveLength(Math.min(count, 5));
      expect(membersOf(c, null)).toEqual([]);
    }
  });

  it("cả nhóm nhận điểm nhóm, điểm riêng không bị ghi đè và quay lại theo nhóm được", () => {
    const { c, x, of } = sample();
    const g = addGroup(c).id;
    moveTo(c, ["300", "301", "302"], g);
    setGrade(c, x, "302", 5);
    setByGroup(c, x.id, true);
    setGroupGrade(c, x.id, g, 8);
    expect([0, 1, 2, 3].map((i) => of(i))).toEqual([8, 8, 5, null]);
    expect(scoreClass(c)[0].cells[x.id].final).toBe(8);
    setGrade(c, x, "301", 6);
    setGroupGrade(c, x.id, g, 9);
    expect([0, 1, 2].map((i) => of(i))).toEqual([9, 6, 5]);
    setGrade(c, x, "301", null);
    setGrade(c, x, "302", 9);
    expect(c.grades[x.id]).toEqual({});
    setByGroup(c, x.id, false);
    expect([c.grades[x.id], c.groupGrades]).toEqual([{ "300": 9, "301": 9, "302": 9 }, {}]);
  });

  it("chấm theo nhóm cho một bài trong cột trung bình", () => {
    const { c } = sample();
    const g = addGroup(c).id;
    moveTo(c, ["300"], g);
    setByGroup(c, "p2", true);
    setGrade(c, { id: "p1", name: "" }, "300", 6);
    setGroupGrade(c, "p2", g, 9);
    expect(scoreClass(c)[0].cells[c.columns[1].id].final).toBe(7.5);
  });

  it("đổi nhóm, xoá nhóm không làm mất điểm đã có", () => {
    const { c, x, of } = sample();
    const [a, b] = [addGroup(c).id, addGroup(c).id];
    setByGroup(c, x.id, true);
    moveTo(c, ["300", "301", "302"], a);
    groupsOf(c)[0].leader = "300";
    setGroupGrade(c, x.id, a, 8);
    moveTo(c, ["300"], b);
    expect([of(0), groupsOf(c)[0].leader]).toEqual([8, undefined]);
    setGroupGrade(c, x.id, b, 6);
    moveTo(c, ["301"], b);
    expect(of(1)).toBe(6);
    c.students[2].status = "withdrawn";
    removeGroup(c, a);
    expect([of(2), c.students[2].group, c.groupGrades![x.id][a], groupsOf(c).length]).toEqual([8, undefined, undefined, 1]);
    expect(addGroup(c).name).toBe("Nhóm 3");
  });

  it("dán danh sách từ Excel: mã hoặc họ tên, nhóm trước hoặc sau, ô gộp, đề tài", () => {
    const { c } = sample();
    const p = parsePasted(c, "STT\tMã SV\tHọ lót\tTên\tNhóm\tĐề tài\r\n1\t300\tLê Văn\tAn\t1\tL/C\r\n2\t301\tLê Văn\tBình\tnhóm 1\t\n9\t999\tLạ\tX\t2\n3\t302\tLê Văn\tChi\t\t\n");
    expect(p.rows).toEqual([{ id: "300", group: "Nhóm 1", topic: "L/C" }, { id: "301", group: "nhóm 1", topic: "" }]);
    expect(p.skipped).toEqual(["9 999 Lạ X 2", "Lê Văn Chi (không có nhóm)"]);
    const q = parsePasted(c, "Nhóm A\tle van an\n\tLê Văn Chi\nNhóm B\tLê Văn Em");
    expect(q.rows.map((r) => r.group)).toEqual(["Nhóm A", "Nhóm A", "Nhóm B"]);
    applyPasted(c, q);
    applyPasted(c, { rows: [{ id: "301", group: "NHOM a", topic: "Vận đơn" }], skipped: [], twice: [] });
    expect(groupsOf(c).map((g) => [g.name, g.topic, membersOf(c, g.id).length])).toEqual([["Nhóm A", "Vận đơn", 3], ["Nhóm B", undefined, 1]]);
    expect(groupSheet(c).rows.slice(-1)[0]).toEqual(["Chưa có nhóm", "", 1, "303", "Lê Văn", "Dũng", ""]);
  });

  it("không làm đổi phiếu kê: thu hoạch nhóm vẫn nhập tay", () => {
    const { c, x } = sample();
    divide(c, c.students.map((s) => s.id), 2);
    setByGroup(c, x.id, true);
    expect(buildRows([c], {}, () => ({ two: false, owner: true })).grading.find((r) => r.what === "Thu hoạch nhóm")!.qty).toBeNull();
  });

  it("hai người dạy: chia nhóm và điểm nhóm sang được máy kia, mục của bản mới hơn không bị xoá", () => {
    const { c, x } = sample();
    const g = addGroup(c).id;
    let mine = record(emptyDoc(), c, "A", 1);
    const theirs = mine;
    moveTo(c, ["300", "301"], g);
    setByGroup(c, x.id, true);
    setGroupGrade(c, x.id, g, 8);
    mine = record(mine, c, "A", 2);
    const both = merge(theirs, decodeDoc(encodeDoc(c.id, mine)).doc, "B", 3);
    expect(unflatten(both, c)).toEqual(c);
    expect(conflicts(both)).toEqual([]);
    const odd = { ...both, items: { ...both.items, "tuonglai/x": { v: 1, d: "Z", n: 1, t: 1 } } };
    expect(record(odd, c, "B", 4)).toBe(odd);
  });

  describe("% điểm nhóm", () => {
    const team = () => {
      const t = sample();
      const g = addGroup(t.c).id;
      moveTo(t.c, ["300", "301", "302"], g);
      setByGroup(t.c, t.x.id, true);
      setGroupGrade(t.c, t.x.id, g, 8.5);
      return { ...t, g };
    };

    it("điểm cá nhân = % × điểm nhóm, đổi điểm nhóm thì tính lại", () => {
      const { c, x, g, of } = team();
      setShare(c, x.id, "300", 80);
      setShare(c, x.id, "301", 85);
      setShare(c, x.id, "303", 50); // chưa có nhóm nên không đặt được
      expect([0, 1, 2, 3].map((i) => of(i))).toEqual([6.8, 7.225, 8.5, null]);
      expect(scoreClass(c)[1].cells[x.id].final).toBe(7.2);
      setGroupGrade(c, x.id, g, 9);
      expect(of(0)).toBe(7.2);
      setShare(c, x.id, "300", 120);
      expect(of(0)).toBe(10); // không vượt mức tối đa của cột
      setShare(c, x.id, "300", 0);
      expect(of(0)).toBe(0);
      setShare(c, x.id, "300", null);
      setShare(c, x.id, "301", 100);
      expect(c.shares).toEqual({ [x.id]: {} });
    });

    it("điểm riêng thắng %, nhập % thì theo lại điểm nhóm, nhóm chưa có điểm thì không mất điểm riêng", () => {
      const { c, x, g, of } = team();
      setGrade(c, x, "300", 5);
      expect([of(0), ownGrades(c, x.id).length]).toEqual([5, 1]);
      setShare(c, x.id, "300", 90);
      expect([of(0), ownGrades(c, x.id).length]).toEqual([7.65, 0]);
      setGrade(c, x, "300", 5);
      setGrade(c, x, "303", 4); // không thuộc nhóm nào
      dropOwn(c, x.id);
      expect([of(0), of(3)]).toEqual([7.65, 4]);
      setGrade(c, x, "300", 5);
      setGroupGrade(c, x.id, g, null);
      setShare(c, x.id, "300", 70);
      expect(of(0)).toBe(5);
    });

    it("dùng được cho từng bài; tắt chấm nhóm hoặc đổi nhóm vẫn giữ điểm và không mang % theo", () => {
      const { c, x, g, of } = team();
      setShare(c, x.id, "300", 80);
      setShare(c, x.id, "301", 60);
      const h = addGroup(c).id;
      moveTo(c, ["300"], h);
      expect(of(0)).toBe(6.8);
      dropOwn(c, x.id);
      setGroupGrade(c, x.id, h, 9);
      expect(of(0)).toBe(9);
      setByGroup(c, x.id, false);
      expect([c.grades[x.id], c.shares, of(1)]).toEqual([{ "300": 9, "301": 5.1, "302": 8.5 }, {}, 5.1]);
      setByGroup(c, "p1", true);
      setGroupGrade(c, "p1", g, 8);
      setShare(c, "p1", "301", 50);
      expect(scoreClass(c)[1].cells[c.columns[1].id].final).toBe(4);
    });

    it("bảng điểm tổng có cột %, số cột khớp tiêu đề", () => {
      const { c, x } = team();
      setShare(c, x.id, "300", 80);
      setGrade(c, x, "301", 5);
      const [head, ...rows] = gradebookSheet(c).rows;
      const k = head.indexOf("Thu hoạch nhóm: % điểm nhóm");
      expect(rows.map((r) => [r[k], r[k + 1]])).toEqual([[80, 6.8], [null, 5], [100, 8.5], [null, null], [null, null]]);
      expect(rows.every((r) => r.length === head.length)).toBe(true);
    });

    it("đồng bộ giữ %, bản ứng dụng cũ không mở nhầm được", () => {
      const { c, x } = team();
      const plainDoc = record(emptyDoc(), c, "a", 1);
      expect(encodeDoc(c.id, plainDoc)).toContain('"formatVersion":2');
      setShare(c, x.id, "300", 80);
      const doc = record(plainDoc, c, "a", 2);
      const text = encodeDoc(c.id, doc);
      expect(text).toContain('"formatVersion":3');
      const back = unflatten(decodeDoc(text).doc, { id: c.id, archived: false });
      expect(back.shares).toEqual({ [x.id]: { "300": 80 } });
      expect(record(doc, back, "b", 3)).toBe(doc);
      // Hai máy cùng sửa % của một người: báo trùng để chọn.
      const one = structuredClone(c), two = structuredClone(c);
      setShare(one, x.id, "300", 70);
      setShare(two, x.id, "300", null);
      const m = merge(record(doc, one, "a", 4), record(doc, two, "b", 5), "a", 6);
      expect(conflicts(m)).toHaveLength(1);
    });
  });
});
