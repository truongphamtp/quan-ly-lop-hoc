import { describe, expect, it } from "vitest";
import { missing, planFor, readClos, steps, termNote, toWeights, weightProblems, type Draft, type OnPage } from "../src/core/syllabusUpload";
import { addColumns, hasSyllabus, sameName } from "../src/core/syllabus";
import { makeColumn } from "../src/core/classroom";
import type { ClassRoom } from "../src/core/types";

const items = [["Chuyên cần (qua Hỏi đáp)", 10], ["Kiểm tra Giữa kỳ", 15], ["Thực hành & Thực tế", 20], ["Kiểm tra Cuối kỳ", 55]].map(([name, weight]) => ({ name: name as string, weight: weight as number }));

describe("đưa đề cương lên MyDTU", () => {
  it("xếp cột điểm vào đúng ô và kiểm tra quy định của trang", () => {
    const { weights, unknown } = toWeights(items);
    expect(unknown).toEqual([]);
    expect(weights).toMatchObject({ ChuyenCan: 10, KiemTraGiuaKy: 15, ThucHanhThucTe: 20, KiemTraCuoiKy: 55, DoAnNhom: 0 });
    expect(weightProblems(weights)).toEqual([]);
    expect(weightProblems({ ...weights, KiemTraCuoiKy: 60, ChuyenCan: 5 }).length).toBeGreaterThan(0);
    expect(toWeights([{ name: "Đồ án nhóm cuối kỳ", weight: 15 }, { name: "Bài tập nhóm", weight: 10 }]).weights).toMatchObject({ DoAnNhom: 25, KiemTraCuoiKy: 0, BaiTapVeNha: 0 });
    expect(toWeights([{ name: "Thuyết trình", weight: 10 }]).unknown).toEqual(["Thuyết trình 10%"]);
  });
  it("điền Word vào lớp lấy từ MyDTU không sinh cột trùng", () => {
    const cols = [makeColumn("Chuyên cần", 10, "attendance"), makeColumn("Giữa kỳ", 10, "manual"), makeColumn("Thực hành", 25, "manual")];
    addColumns(cols, items.slice(0, 3));
    expect(cols.map((x) => [x.name, x.weight])).toEqual([["Chuyên cần", 10], ["Giữa kỳ", 15], ["Thực hành", 20]]);
    expect(sameName("Thực hành và Thực tế", "Thực hành")).toBe(true);
    expect(sameName("Thực hành nhóm", "Thực hành")).toBe(false);
  });
  it("đề cương chỉ có tỷ lệ điểm thì vẫn tính là chưa có", () => {
    const s = { code: "IB 351", title: "", credits: {}, items: [], topics: [] };
    expect([hasSyllabus(undefined), hasSyllabus(s), hasSyllabus({ ...s, topics: [{ hours: 2, lines: ["A"] }] })]).toEqual([false, false, true]);
  });
  it("đọc CLO, ghép câu bị ngắt dòng, dừng ở bảng quan hệ", () => {
    expect(readClos(["CHUẨN ĐẦU RA MÔN HỌC (CLOs)", "Khi kết thúc:", "CLO.1 Xác định được", "các luật.", "", "CLO.2: Phân tích", "MỐI QUAN HỆ GIỮA CHUẨN ĐẦU RA MÔN HỌC (CLOs)", "CLO.1"])).toEqual(["CLO.1: Xác định được các luật.", "CLO.2: Phân tích"]);
  });
  it("chỉ thêm dòng thiếu; trang có dòng lạ thì không đụng tới", () => {
    expect(missing(["CLO.1: A", "CLO.2: B"], ["clo.1 – a"])).toEqual(["CLO.2: B"]);
    expect(missing(["CLO.1: má"], ["CLO.1: mà"])).toBeNull();
  });
  it("nhận ra học kỳ ghi trong Word khác học kỳ của lớp", () => {
    expect(termNote("Học Kỳ 1 – Năm Học: 2026 - 2027", "HKII 2026-2027")).not.toBe("");
    expect(termNote("Học Kỳ 2 – Năm Học: 2026 - 2027", "HKII 2026-2027")).toBe("");
  });
  it("lưu xong thì lần sau không còn gì để lưu; ngày đã qua và ngày đã có thì bỏ", () => {
    const topics = [{ label: "Chương 1", hours: 4, lines: ["Mở đầu"] }];
    const s = (date: string) => ({ id: date, date, time: "07:00-09:00" });
    const c = { sessions: ["2027-01-04", "2027-01-11", "2027-01-18"].map(s) } as unknown as ClassRoom;
    const d = { weights: toWeights(items).weights, html: "<p>Đề &amp; cương</p>", clos: ["CLO.1: A"], conts: ["Chương 1: Mở đầu"], syllabus: { topics } } as unknown as Draft;
    const now: OnPage = { approved: false, rule: "0", weights: {}, html: "", text: "", clos: [], conts: [], lessons: ["2027-01-11"] };
    const p = planFor(d, now, c, "2027-01-05");
    expect([p.main, p.replaces, p.clos.length, p.conts.length, p.lessons.map((l) => l.date)]).toEqual([true, false, 1, 1, ["2027-01-18"]]);
    expect(steps(planFor(d, { ...now, rule: "5", weights: d.weights, text: "Đề & cương", clos: d.clos, conts: d.conts, lessons: ["2027-01-11", "2027-01-18"] }, c, "2027-01-05"))).toBe(0);
  });
});
