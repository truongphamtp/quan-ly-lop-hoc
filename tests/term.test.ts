import { expect, it } from "vitest";
import { defaultTerm, formatTerm, parseTerm, schoolYear, termKey, termLabel, yearChoices } from "../src/core/term";

const day = (s: string) => new Date(`${s}T12:00:00`);

it("năm học tự sang năm mới từ tháng 8", () => {
  expect(["2026-12-30", "2027-07-31", "2027-08-01"].map((d) => schoolYear(day(d)))).toEqual(["2026-2027", "2026-2027", "2027-2028"]);
  expect(yearChoices(day("2026-12-30"))).toEqual(["2027-2028", "2026-2027", "2025-2026", "2024-2025"]);
  expect(yearChoices(day("2026-12-30"), "2020-2021").pop()).toBe("2020-2021");
});

it("các cách ghi học kỳ cũ được hiểu là một", () => {
  const same = ["HK2 2026-2027", "HKII 2026-2027", "Học kỳ 2, 2026 - 2027", "hk 2 26-27"];
  expect(new Set(same.map(termKey))).toEqual(new Set(["hk2 2026 2027"]));
  expect(new Set(same.map(termLabel))).toEqual(new Set(["HKII 2026-2027"]));
  expect(["HK1 2026-2027", "HKI 2026-2027", "Hè 2025-2026"].map((x) => formatTerm(parseTerm(x)))).toEqual(["HK1 2026-2027", "HK1 2026-2027", "Hè 2025-2026"]);
  // Tên tự đặt không hiểu được thì giữ nguyên.
  expect([termLabel(" Đợt 3 "), termKey("HK2"), termLabel("HK3 2026-2027")]).toEqual(["Đợt 3", "hk2", "HK3 2026-2027"]);
});

it("học kỳ điền sẵn cho lớp mới", () => {
  expect(defaultTerm("HK2 2026-2027", day("2026-12-30"))).toBe("HK2 2026-2027");
  expect(defaultTerm("HK2 2026-2027", day("2027-08-10"))).toBe("HK1 2027-2028");
  expect(["2026-12-30", "2027-02-01", "2027-06-15"].map((d) => defaultTerm("", day(d)))).toEqual(["HK2 2026-2027", "HK2 2026-2027", "Hè 2026-2027"]);
  expect(defaultTerm("", day("2026-12-24"))).toBe("HK1 2026-2027");
});
