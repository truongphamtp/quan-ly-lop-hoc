import { expect, it } from "vitest";
import { createClass, defaultRules, readClass } from "../src/core/classroom";
import { creditInfo, defaultHeader } from "../src/core/logbook";
import { codeFromName } from "../src/core/roster";
import { buildRows } from "../src/core/statement";
import { creditsOf, findSubject, joinCode, kindOf, plannedHours, splitCode } from "../src/core/subjects";
import { emptyDoc, record, unflatten } from "../src/core/sync";

const cls = (code: string, kind = "", name = code) => createClass({ name, code, term: "", kind, columns: [], rules: defaultRules(), roster: null });

it("tách mã lớp, kể cả mã có gạch nối", () => {
  expect(["IB404SA", "ib 404 f", "CMU-CS252A", "BPH-I250", "abc"].map(splitCode)).toEqual([
    { code: "IB", number: "404", section: "SA" }, { code: "IB", number: "404", section: "f" }, { code: "CMU-CS", number: "252", section: "A" }, { code: "BPH-I", number: "250", section: "" }, null,
  ]);
  expect(["DiemDanh_IB404F.xls", "CLASS_IB404F-Chuyen_can.xls", "DiemDanh_CMU-CS252A.xls", "CLASS_PSU-MGT396B-Chuyen_can.xls", "DiemDanh_IB404F (1).xls"].map(codeFromName).map((x) => x.slice(0, 11))).toEqual(["IB404F", "IB404F", "CMU-CS252A", "PSU-MGT396B", codeFromName("DiemDanh_IB404F (1).xls").slice(0, 11)]);
});

it("tên, tín chỉ, giờ quy định theo danh mục", () => {
  expect(findSubject("IB404SA")).toMatchObject({ name: "Nghiệp Vụ Xuất Nhập Khẩu", credits: { LEC: 2 } });
  expect(["IB404SA", "IB404", "ACC403B", "ACC403SB", "ACC403B1", "ACC403SB2", "ACC403", "ZZZ999A"].map(kindOf)).toEqual(["LEC", "LEC", "LEC", "LEC", "LAB", "LAB", "", ""]);
  // Môn vừa lý thuyết vừa thực hành: số tín chỉ theo loại hình, chưa chọn loại hình thì chưa biết.
  expect([creditsOf("CS 211", "LEC"), creditsOf("CS 211", "LAB"), creditsOf("CS 211"), creditsOf("ZZZ 999")]).toEqual([3, 1, undefined, undefined]);
  expect([plannedHours("404", 2), plannedHours("351", 3), plannedHours("396", 1), plannedHours("496", 1), plannedHours("296", 1), plannedHours("496", 3), plannedHours("101", 4)]).toEqual([30, 45, 45, 45, 15, 45, 60]);
});

it("lớp cũ chưa đặt tên môn cũng được điền; chỗ đã sửa tay thì giữ", () => {
  const c = cls("IB404SA", "LEC");
  expect(defaultHeader(c, "")).toMatchObject({ subject: "Nghiệp Vụ Xuất Nhập Khẩu", subjectCode: "IB 404", classCode: "SA" });
  expect(defaultHeader({ ...c, logbook: { subject: "", subjectCode: "IB 351", classCode: "X" } }, "").subject).toBe("Thương Mại Quốc Tế");
  expect(defaultHeader(cls("IB404SA", "LEC", "Tên riêng"), "").subject).toBe("Tên riêng");
  expect(creditInfo(c)).toEqual({ credits: 2, hours: 30 });
  expect(creditInfo({ ...c, credits: 3 })).toEqual({ credits: 3, hours: 45 });
  expect(creditInfo(cls("ZZZ999A"))).toEqual({ credits: undefined, hours: undefined });
  const rows = buildRows([c, cls("MGT396SC", "PRJ"), cls("MGT296A", "DIS"), cls("ZZZ999A", "LEC")], {}, () => ({ two: false, owner: true })).teaching;
  expect(rows.map((r) => [r.code, r.number, r.credits, r.planned, r.actual])).toEqual([["IB", "404", 2, 30, 30], ["MGT", "296", 1, 15, 15], ["ZZZ", "999", undefined, 0, 0], ["MGT", "396", 1, 45, 45]]);
});

it("số tín chỉ sửa tay đi qua đồng bộ và sao lưu", () => {
  const c = { ...cls("IB404SA", "LEC"), credits: 3 };
  const doc = record(emptyDoc(), c, "a", 1);
  expect(unflatten(doc, c).credits).toBe(3);
  const { credits: _, ...none } = c;
  expect(unflatten(record(doc, none, "a", 2), c).credits).toBeUndefined();
  expect(readClass(JSON.stringify(c))?.credits).toBe(3);
});

it("tách và ghép mã môn, số hiệu, lớp", () => {
  expect(splitCode("ib404SA")).toEqual({ code: "IB", number: "404", section: "SA" });
  for (const x of ["IB404SA", "CMU-CS252A", "ACC403B1-2", "IB404", "IB404 1A"]) expect(joinCode(splitCode(x)!)).toBe(x);
});
