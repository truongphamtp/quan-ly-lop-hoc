import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createClass, defaultRules, makeColumn } from "../src/core/classroom";
import { addColumns, applySyllabus, bySchool, parseSyllabus, planContent, contentMode, previewContent, sameSubject, syllabusFromPage, similarClass, switchContent } from "../src/core/syllabus";
import { emptyDoc, record, unflatten } from "../src/core/sync";

const C = "\u0007";
const row = (...cells: string[]) => cells.flatMap((c) => [...c.split("\n"), C]);
const topics = [{ hours: 6, lines: ["A"] }, { hours: 14, lines: ["B"] }, { hours: 6, lines: ["C"] }, { hours: 4, lines: ["D"] }];

describe("đề cương môn học", () => {
  const bin = "src-tauri/target/debug/sheet";
  it.skipIf(!existsSync(bin)).each(["doc", "docx"])("đọc file .%s theo mẫu của trường", (ext) => {
    const s = parseSyllabus(JSON.parse(execFileSync(bin, ["word"], { input: readFileSync(`tests/de-cuong-mau.${ext}`) }).toString()));
    expect(s).toMatchObject({ code: "ABC 404", title: "MÔN HỌC THỬ", credits: { LEC: 2 } });
    expect(s.items).toEqual([
      { name: "Chuyên cần", weight: 10, school: false }, { name: "Kiểm tra Giữa kỳ", weight: 15, school: false },
      { name: "Đồ án nhóm", weight: 20, school: false }, { name: "Kiểm tra Cuối kỳ", weight: 55, school: true },
    ]);
    expect(s.topics).toEqual([[6, "Mở đầu"], [14, "Phần chính"], [6, "Phần áp dụng"], [4, "Phần ôn tập"]].map(([hours, t], i) => ({ hours, lines: [t], label: `Chương ${i + 1}` })));
  });

  it("nhận các cách trình bày khác", () => {
    const s = parseSyllabus(["DTE-IT 152 - HƯỚNG NGHIỆP 2", "Nội dung chi tiết", ...row("STT", "Nội dung", "Số tiết"), ...row("1", "- Ý một;\n- Ý hai", "4 tiết"), ...row("2", "Ý ba", "2,5 tiết"), "Hình thức đánh giá", "1. Chuyên cần: 20%", "2. Bài tập nhóm: 30 %", "3. Kiểm tra kết thúc học phần: 50%", "Mục tiêu", "Đạt 80%"]);
    expect(s.topics).toEqual([{ hours: 4, lines: ["Ý một", "Ý hai"], label: "Chương 1" }, { hours: 2.5, lines: ["Ý ba"], label: "Chương 2" }]);
    // Môn hướng nghiệp: giảng viên nhập cả điểm kết thúc học phần.
    expect(s.items).toEqual([{ name: "Chuyên cần", weight: 20, school: false }, { name: "Bài tập nhóm", weight: 30, school: false }, { name: "Kết thúc học phần", weight: 50, school: false }]);
    expect(() => parseSyllabus(["Một văn bản khác", "có 10%"])).toThrow();
  });

  it("chỉ bỏ điểm thi cuối kỳ do trường nhập", () => {
    expect(["Kiểm tra Cuối kỳ", "Thi kết thúc học phần", "Đồ án Cuối kỳ", "Báo cáo nhóm cuối kỳ", "Kiểm tra Giữa kỳ"].map((x) => bySchool(x, false))).toEqual([true, true, false, false, false]);
    expect(bySchool("Kiểm tra Cuối kỳ", true)).toBe(false);
  });

  it("thêm cột mà không đụng vào cột và điểm đã có", () => {
    const mine = [makeColumn("CC", 5, "attendance"), { ...makeColumn("Giữa kỳ", 5, "average"), parts: [{ id: "p", name: "Bài 1", weight: 1 }] }, makeColumn("Phát biểu", 5)];
    const ids = mine.map((x) => x.id);
    addColumns(mine, [{ name: "Chuyên cần", weight: 10 }, { name: "Kiểm tra Giữa kỳ", weight: 15 }, { name: "Đồ án nhóm", weight: 20 }, { name: "Kiểm tra Cuối kỳ", weight: 55 }]);
    expect(mine.map((x) => [x.name, x.weight, x.kind, !!x.byGroup])).toEqual([["CC", 10, "attendance", false], ["Giữa kỳ", 15, "average", false], ["Phát biểu", 5, "manual", false], ["Đồ án nhóm", 20, "manual", true], ["Kết thúc học phần", 55, "manual", false]]);
    expect([mine.slice(0, 3).map((x) => x.id), mine[1].parts.length]).toEqual([ids, 1]);
  });

  it("chia nội dung theo giờ của từng buổi", () => {
    const short = (h: number[], t = topics) => planContent(h, t).map((x) => x.replace(" (tiếp theo)", "+")).join(" ");
    expect(short(Array(15).fill(2))).toBe("A A+ A+ B B+ B+ B+ B+ B+ B+ C C+ C+ D D+");
    // Buổi 3 giờ vắt qua hai nội dung thì ghi cả hai.
    expect(short(Array(10).fill(3))).toBe("A A+ B B+ B+ B+ B; C C+ C; D D+");
    // Lịch ngắn hoặc dài hơn đề cương: nội dung nào cũng có buổi.
    for (const n of [1, 2, 3, 4, 7, 14, 22]) for (const len of [1, 2, 3, 4]) {
      const plan = planContent(Array(n).fill(len), topics);
      expect(plan.every(Boolean)).toBe(true);
      expect("ABCD".split("").every((x) => plan.join(" ").includes(x))).toBe(true);
    }
    // Nội dung dài thì không thêm “(tiếp theo)” để còn vừa ô in.
    expect(planContent([2, 2], [{ hours: 4, lines: ["x".repeat(75)] }])).toEqual(["x".repeat(75), "x".repeat(75)]);
    expect(short([2, 2, 2], [{ hours: 6, lines: ["x", "y", "z"] }])).toBe("x y z");
    expect(short([2, 2], [{ hours: 4, lines: ["x", "y", "z", "t"] }])).toBe("x; y z; t");
  });

  it("giữ nội dung đã viết, lấy tín chỉ khi danh mục không có", () => {
    const c = createClass({ name: "x", code: "ZZZ999A", term: "", kind: "LEC", columns: [], rules: defaultRules(), roster: { code: "", problems: [], students: [], sessions: [1, 2, 3].map((d) => ({ date: `2027-01-0${d}`, time: "13:00-15:00" })) } });
    c.sessions[1].content = "đã viết";
    const s = { code: "ZZZ 999", title: "", credits: { LEC: 2 }, items: [], topics: topics.slice(0, 1) };
    expect(previewContent(c, s.topics, false)).toEqual(["A", null, "A (tiếp theo)"]);
    applySyllabus(c, s, { items: [], content: true, overwrite: false });
    expect([c.sessions.map((x) => x.content), c.credits]).toEqual([["A", "đã viết", "A (tiếp theo)"], 2]);
    applySyllabus(c, s, { items: [], content: true, overwrite: true });
    expect(c.sessions[1].content).toBe("A (tiếp theo)");
    expect([sameSubject(s, "ZZZ 999"), sameSubject(s, "IB 404"), sameSubject({ code: "" }, "IB 404")]).toEqual([true, false, true]);
  });

  it("lớp cùng môn cho mượn đề cương", () => {
    const s = { code: "ACC 403", title: "", credits: {}, items: [], topics };
    const make = (code: string, term: string, has = true, archived = false) => ({ ...createClass({ name: code, code, term, kind: "", columns: [], rules: defaultRules(), roster: null }), archived, ...(has && { syllabus: s }) });
    const all = [make("ACC403F", "HK2 2026-2027", false), make("ACC403B1", "HK2 2026-2027"), make("ACC403D", "HK1 2026-2027", true, true), make("ACC403B", "HK2 2026-2027"), make("IB404SA", "HK2 2026-2027")];
    const from = (code: string, kind: string, list = all, term = "HK2 2026-2027") => similarClass(list, code, kind, term)?.code;
    expect([from("ACC403H", "LEC"), from("ACC403H1", "LAB"), from("ACC404B", "LEC"), from("ACC", ""), from("IB 404", "LEC")]).toEqual(["ACC403B", "ACC403B1", undefined, undefined, "IB404SA"]);
    // Lớp đã lưu trữ chỉ cho mượn trong cùng năm học.
    expect([from("ACC403H", "LEC", [all[2]]), from("ACC403H", "LEC", [all[2]], "HK1 2027-2028")]).toEqual(["ACC403D", undefined]);
    expect(unflatten(record(emptyDoc(), all[3], "a", 1), all[3]).syllabus).toEqual(s);
  });

  it("chỉ ghi chương hoặc ghi nội dung, không tràn ô", () => {
    const long = [{ hours: 3, lines: ["a".repeat(60)], label: "Chương 1" }, { hours: 3, lines: ["b".repeat(60)], label: "Chương 2" }, { hours: 2, lines: ["c".repeat(120)], label: "Chương 3" }];
    expect(planContent([2, 2, 2, 2], long, "chapter")).toEqual(["Chương 1", "Chương 1; Chương 2", "Chương 2 (tiếp theo)", "Chương 3"]);
    expect(planContent([2, 2, 2, 2], long, "text")).toEqual(["a".repeat(60), "Chương 1; Chương 2", "b".repeat(60) + " (tiếp theo)", "Chương 3"]);
    // Đề cương lưu từ bản 1.2.0 chưa có số chương.
    expect(planContent([2, 2], [{ hours: 2, lines: ["x"] }, { hours: 2, lines: ["y"] }], "chapter")).toEqual(["Chương 1", "Chương 2"]);

    const c = createClass({ name: "x", code: "ZZZ999A", term: "", kind: "LEC", columns: [], rules: defaultRules(), roster: { code: "", problems: [], students: [], sessions: [1, 2, 3, 4].map((d) => ({ date: `2027-01-0${d}`, time: "13:00-15:00" })) } });
    const now = () => c.sessions.map((x) => x.content);
    c.sessions[3].content = "tự viết";
    expect(contentMode(c)).toBe(null);
    applySyllabus(c, { code: "ZZZ 999", title: "", credits: {}, items: [], topics }, { items: [], content: true, overwrite: false, mode: "text" });
    const text = now();
    expect([contentMode(c), text[3]]).toEqual(["text", "tự viết"]);
    switchContent(c, "chapter");
    expect(contentMode(c)).toBe("chapter");
    expect(now().slice(0, 3).every((x) => x!.startsWith("Chương"))).toBe(true);
    c.sessions[0].content = "Chương 1, làm bài tập";
    switchContent(c, "text");
    expect(now()).toEqual(["Chương 1, làm bài tập", text[1], text[2], "tự viết"]);
  });
});

it("đề cương trên trang MyDTU: tìm bảng theo chữ ở hàng đầu", () => {
  const row = (...c: string[]) => c.map((x) => (x ? [x] : []));
  const clo = [row("CLO", "Hình thức đánh giá", "Điểm"), row("CLO.1", "Bài tập", "cao")];
  const scores = [row("HÌNH THỨC đánh giá", "% điểm"), row("Chuyên cần", "10%"), row("Đồ án nhóm", "35%"), row("Kiểm tra Cuối kỳ", "55%"), row("Tổng", "100%")];
  const topics = [row("Thứ tự Nội dung Đề mục", "Thời lượng", "Chủ đề", "Nội dung Đọc"), row("CONT. 1", "6 giờ", "Mở đầu", "[REF 1]"), row("CONT. 2", "9 giờ", "Phần chính", "")];
  const page = { lines: ["ĐẠI HỌC DUY TÂN"], tables: [clo, topics, scores], weights: [{ name: "Chuyên cần", weight: 100 }], approved: true };
  const s = syllabusFromPage(page, "IB404F", "Nghiệp Vụ Xuất Nhập Khẩu")!;
  expect(s.code).toBe("IB 404");
  expect(s.items.map((x) => [x.name, x.weight, x.school])).toEqual([["Chuyên cần", 10, false], ["Đồ án nhóm", 35, false], ["Kiểm tra Cuối kỳ", 55, true]]);
  expect(s.topics.map((x) => [x.label, x.hours, x.lines[0]])).toEqual([["Chương 1", 6, "Mở đầu"], ["Chương 2", 9, "Phần chính"]]);
  // Bảng thiếu thì dùng các ô tỷ lệ trên trang; trang trống thì không có đề cương.
  expect(syllabusFromPage({ ...page, tables: [clo, topics] }, "IB404F", "")!.items).toEqual([{ name: "Chuyên cần", weight: 100, school: false }]);
  expect(syllabusFromPage({ lines: [], tables: [], weights: [], approved: false }, "IB404F", "")).toBeNull();
});
