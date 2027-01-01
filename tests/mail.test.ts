import { describe, expect, it } from "vitest";
import { createClass, defaultRules, fromQll, makeColumn, toQll } from "../src/core/classroom";
import { addGroup, applyPasted, groupsOf, membersOf, moveTo, parsePasted } from "../src/core/groups";
import { absentLast, atLimit, compose, draftProblem, issues, lastMail, leadersOf, parseEmails, putMail, setEmail, suggest, takeOver, templates, validEmail } from "../src/core/mail";
import { applyRoster, makeSession } from "../src/core/roster";
import { conflicts, decodeDoc, emptyDoc, encodeDoc, merge, record, unflatten } from "../src/core/sync";
import { mailHtml } from "../src/core/mailHtml";
import type { ClassRoom, MailRecord } from "../src/core/types";

const NAMES = ["An", "Bình", "Chi", "Dũng", "Em"];
const sample = (): ClassRoom =>
  createClass({
    name: "Xuất nhập khẩu", code: "IB404F", term: "", columns: [makeColumn("Giữa kỳ", 20)], rules: { ...defaultRules(), warnAt: 2 },
    roster: { code: "", problems: [], sessions: [], students: NAMES.map((first, i) => ({ id: `30${i}`, last: "Lê Văn", first, dob: "" })) },
  });
const mail = (id: string, at: string, to: MailRecord["to"]): MailRecord => ({ id, at, from: "gv@gmail.com", subject: "Chào {Tên}", body: "x", files: [], to });
const to = (id: string, state: MailRecord["to"][0]["state"]) => ({ id, email: `${id}@gmail.com`, state, values: { "Tên": id } });

describe("email sinh viên", () => {
  it("nhận ra email thiếu, sai dạng, gõ nhầm, trùng", () => {
    const c = sample();
    ["an@gmial.com", "b@gmail", "chung@gmail.com", "chung@gmail.com", ""].forEach((e, i) => setEmail(c, `30${i}`, e));
    expect([...issues(c).values()].map((x) => x.kind)).toEqual(["typo", "bad", "twice", "twice", "missing"]);
    expect(issues(c).get("300")!.fix).toBe("an@gmail.com");
    for (const ok of ["a@gmail.com", "a@mail.com", "a@dtu.edu.vn", "a@due.edu.vn", "a@fpt.com"]) expect(suggest(ok)).toBeNull();
    for (const bad of ["a@b", "a b@x.vn", "a@x.vn,b@x.vn", "á@x.vn", "a..b@x.vn", ".a@x.vn", "a@x.vn\nBcc: b@x.vn"]) expect(validEmail(bad)).toBe(false);
  });

  it("dán email: thứ tự cột tuỳ ý, họ lót và tên tách cột, điền nhiều lần lấy dòng cuối", () => {
    const c = sample();
    setEmail(c, "300", "cu@gmail.com");
    const p = parseEmails(c, "Dấu thời gian\tEmail\tMã SV\n1/1\tAN@gmail.com \t300\n1/2\tLê <chi@gmail.com>\t302\n1/3\tchi2@gmail.com\t302\n5\tLê Văn\tDũng\td@gmail.com\n9\tla@gmail.com\t999\nLê Văn Em\t");
    expect(p.rows).toEqual([{ id: "300", email: "an@gmail.com" }, { id: "302", email: "chi2@gmail.com" }, { id: "303", email: "d@gmail.com" }]);
    expect(p.replaced).toBe(1);
    expect(p.skipped).toEqual(["9 la@gmail.com 999", "Lê Văn Em (không có email)"]);
    expect(parseEmails(c, "300 a@x.vn\n301, b@x.vn\n302;c@x.vn").rows.map((r) => r.email)).toEqual(["a@x.vn", "b@x.vn", "c@x.vn"]);
  });

  it("dán danh sách nhóm có cột email và nhóm trưởng", () => {
    const c = sample();
    applyPasted(c, parsePasted(c, "STT\tMã\tHọ tên\tNhóm\tĐề tài\tEmail\tVai trò\n1\t300\tLê Văn An\t1\tL/C\tan@gmail.com\tNhóm trưởng\n2\t301\tLê Văn Bình\t1\t\tbinh@gmail.com\t\n3\t302\tLê Văn Chi\tb@gmail.com\t2"));
    expect(c.students.map((s) => s.email)).toEqual(["an@gmail.com", "binh@gmail.com", "b@gmail.com", undefined, undefined]);
    expect(groupsOf(c).map((g) => [g.name, g.topic, g.leader, membersOf(c, g.id).length])).toEqual([["Nhóm 1", "L/C", "300", 2], ["Nhóm 2", undefined, undefined, 1]]);
    // Chỉ có email: không đụng tới nhóm, không coi số thứ tự là tên nhóm.
    applyPasted(c, parsePasted(c, "1\t300\tLê Văn An\tmoi@gmail.com\n2\t303\tLê Văn Dũng\td@gmail.com"));
    expect(groupsOf(c).length).toBe(2);
    expect([c.students[0].email, c.students[0].group, c.students[3].email, c.students[3].group]).toEqual(["moi@gmail.com", groupsOf(c)[0].id, "d@gmail.com", undefined]);
    // Nhóm ở cột đầu, email ở cột cuối.
    const q = parsePasted(c, "Nhóm A\t303\td@gmail.com\n\t304\te@gmail.com");
    expect(q.rows.map((r) => r.group)).toEqual(["Nhóm A", "Nhóm A"]);
  });
});

describe("dán nhóm 4 cột", () => {
  it("MSSV hoặc họ tên, nhóm, email, đề tài; ô trống không bị lấy nhầm cột khác", () => {
    const c = sample();
    const p = parsePasted(c, "MSSV\tNhóm\tEmail\tĐề tài\n300\t1\tan@gmail.com\tL/C\nLê Văn Bình\tNhóm 1\t\t\n302\t2\t\tVận đơn\n303\t\td@gmail.com\tL/C\n304\t2\tem.gmail.com\t");
    expect(p.skipped).toEqual([]);
    applyPasted(c, p);
    expect(groupsOf(c).map((g) => [g.name, g.topic, membersOf(c, g.id).map((s) => s.id)])).toEqual([["Nhóm 1", "L/C", ["300", "301"]], ["Nhóm 2", "Vận đơn", ["302", "304"]]]);
    expect(c.students.map((s) => s.email)).toEqual(["an@gmail.com", undefined, undefined, "d@gmail.com", "em.gmail.com"]);
    expect(issues(c).get("304")!.kind).toBe("bad");
    const d = sample();
    const q = parsePasted(d, "300\t1\t\t\tX\n301\t1\tb@gmail.com\tL/C\tx\n302\t2\t\t\t\n303\t2\td@gmail.com\t\t x \n304\t\te@gmail.com\t\tX");
    applyPasted(d, q);
    expect([q.twice, groupsOf(d).map((g) => [g.name, g.topic, g.leader])]).toEqual([["Nhóm 1"], [["Nhóm 1", "L/C", "300"], ["Nhóm 2", undefined, "303"]]]);
    expect(d.students[4]).toMatchObject({ email: "e@gmail.com" });
    // Có thêm cột số thứ tự ở đầu vẫn nhận ra dấu X.
    expect(parsePasted(sample(), "1\t300\t1\ta@gmail.com\tL/C\tX\n2\t301\t1\tb@gmail.com\t\t").rows.map((r) => [r.group, r.topic, !!r.leader])).toEqual([["Nhóm 1", "L/C", true], ["Nhóm 1", "", false]]);
    // Chưa chép đủ cột vẫn nhận được.
    expect(parsePasted(c, "300\t3\n301\t3").rows.map((r) => r.group)).toEqual(["Nhóm 3", "Nhóm 3"]);
    expect(parsePasted(c, "300\t3\ta@gmail.com\n301\t3\tb@gmail.com").rows.map((r) => [r.group, r.email])).toEqual([["Nhóm 3", "a@gmail.com"], ["Nhóm 3", "b@gmail.com"]]);
  });
});

describe("người nhận và nội dung", () => {
  it("chỉ gửi nhóm trưởng; nhóm thiếu nhóm trưởng được nêu tên", () => {
    const c = sample();
    const [a, b, d] = [addGroup(c), addGroup(c), addGroup(c)];
    moveTo(c, ["300", "301"], a.id);
    moveTo(c, ["302"], b.id);
    moveTo(c, ["303", "304"], d.id);
    groupsOf(c)[0].leader = "301";
    groupsOf(c)[2].leader = "303";
    c.students[3].status = "withdrawn";
    const r = leadersOf(c, [a.id, b.id, d.id]);
    expect(r.leaders.map((s) => s.id)).toEqual(["301"]);
    expect(r.without.map((g) => g.name)).toEqual(["Nhóm 2", "Nhóm 3"]);
    expect(leadersOf(c, [b.id]).leaders).toEqual([]);
  });

  it("điền riêng từng người và chặn chỗ chưa điền", () => {
    const c = sample();
    c.sessions = ["2027-01-04", "2027-01-11", "2027-01-18"].map((d, i) => ({ ...makeSession(d), id: `b${i}`, taken: i < 2 }));
    c.marks = { b0: { "300": "absent" }, b1: { "300": "excused", "301": "absent", "302": "late" } };
    c.grades[c.columns[0].id] = { "300": 7.5 };
    setEmail(c, "300", "an@gmail.com");
    setEmail(c, "301", "sai");
    const d = { subject: "[{Lớp}] {Tên}", body: "{Số buổi vắng} buổi: {Ngày vắng}. {Điểm Giữa kỳ}. {Nhóm}" };
    const all = compose(c, c.students, d);
    expect(all.length).toBe(1);
    expect(all[0]).toMatchObject({ subject: "[IB404F] An", body: "2 buổi: 04/01, 11/01 (có phép). 7,5. ", blank: ["Nhóm"] });
    expect(draftProblem(c, d)).toBeNull();
    expect(draftProblem(c, { subject: "a", body: "{Tn}" })).toContain("{Tn}");
    for (const t of templates(c, "")) expect(!!draftProblem(c, t), t.name).toBe(t.name !== "Cảnh báo vắng");
    expect(templates(c, "").map((t) => t.name)).toEqual(["Thông báo chung", "Nhắc nộp bài", "Nhắc nhóm trưởng nộp bài", "Tổng kết cuối môn", "Cảnh báo vắng"]);
    expect(absentLast(c).ids).toEqual(["300", "301"]);
    expect(atLimit(c)).toEqual([]);
    c.marks.b1["300"] = "absent";
    expect(atLimit(c)).toEqual(["300"]);
  });
});

describe("tổng kết cuối môn", () => {
  it("chuyên cần, từng cột, từng bài, điểm cộng và tổng của riêng mỗi người", () => {
    const c = sample();
    const [cc, bt, gk] = [makeColumn("Chuyên cần", 10, "attendance"), { ...makeColumn("Bài tập", 40, "average"), parts: [{ id: "p1", name: "Bài 1", weight: 1 }, { id: "p2", name: "Bài 2", weight: 1 }] }, makeColumn("Giữa kỳ", 50)];
    c.columns = [cc, bt, gk];
    Object.assign(c.rules, { base: 10, absent: 1, excused: 0, freeAbsences: 1, latePerAbsence: 0, decimals: 1, bonusTargets: [{ columnId: gk.id, rate: 1 }] });
    c.sessions = ["2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25"].map((d, i) => ({ ...makeSession(d), id: `b${i}`, taken: i < 3 }));
    c.marks = { b0: { "300": "absent" }, b1: { "300": "absent" }, b2: { "300": "late" } };
    c.grades = { p1: { "300": 7 }, p2: { "300": 8, "301": 6 }, [gk.id]: { "300": 8 } };
    c.bonuses = [{ id: "x", studentId: "300", sessionId: null, points: 0.5, reason: "" }];
    setEmail(c, "300", "a@gmail.com");
    setEmail(c, "301", "b@gmail.com");
    const t = templates(c, "GV").find((x) => x.name === "Tổng kết cuối môn")!;
    const [a, b] = compose(c, c.students, { subject: t.subject, body: t.body });
    expect(a.subject).toBe("[IB404F] Kết quả học tập môn Xuất nhập khẩu");
    expect(a.body).toContain("CHUYÊN CẦN\n- Số buổi đã điểm danh: 3\n- Vắng không phép: 2 buổi (04/01, 11/01)\n- Đi muộn: 1 buổi (18/01)\n- Được miễn trừ điểm: 1 buổi\n\nĐIỂM\n- Chuyên cần (10%): 9/10\n- Bài tập (40%): 7,5/10\n   + Bài 1: 7\n   + Bài 2: 8\n- Giữa kỳ (50%): 8,5/10, đã gồm 0,5 điểm cộng\nTổng điểm: 8,15/10\n\nEm");
    expect(a.blank).toEqual([]);
    expect(b.body).toContain("- Tình hình: Đi học đầy đủ, đúng giờ\n");
    expect(b.body).toContain("   + Bài 1: chưa có điểm\n   + Bài 2: 6\n- Giữa kỳ (50%): chưa có điểm\nTổng tạm tính: 3,4 trên tối đa 5 (mới gồm các cột chiếm 50%)");
    expect(b.blank).toEqual(["Điểm Giữa kỳ"]);
  });
});

describe("trình bày thư", () => {
  const html = (s: string) => mailHtml(s, { name: "Xuất <nhập> khẩu", code: "IB404F" });
  it("mục, bảng điểm, danh sách, liên kết", () => {
    const h = html("Chào An,\nDòng hai.\n\nĐIỂM\n- Giữa kỳ (20%): 8,5/10, đã gồm 0,5 điểm cộng\n- Bài tập (30%): chưa có điểm\n   + Bài 1: 7\nTổng tạm tính: 1,7 trên tối đa 2 (mới gồm các cột chiếm 20%)\n\nXem https://a.vn/x?b=1&c=2.\n- Mang máy tính\n- Đến sớm");
    expect(h).toContain("Chào An,<br>Dòng hai.</p>");
    expect(h).toMatch(/<h2[^>]*>ĐIỂM<\/h2><table/);
    expect(h.match(/<table/g)!.length).toBe(3);
    expect(h).toMatch(/Giữa kỳ <span[^>]*>20%<\/span>.*8,5\/10<\/span><br><span[^>]*>đã gồm 0,5 điểm cộng/);
    expect(h).toMatch(/Tổng tạm tính<\/td>.*1,7 trên tối đa 2<\/span><br><span[^>]*>mới gồm các cột chiếm 20%/);
    expect(h).toContain('<a href="https://a.vn/x?b=1&amp;c=2"');
    expect(h.match(/<li/g)!.length).toBe(2);
  });
  it("không để chữ trong thư thành mã HTML", () => {
    const h = html('<img src=x onerror=1>\n- <b>a</b>: "<i>"\n- x: y\nhttps://a.vn/"onclick="1');
    expect(h).not.toMatch(/<(img|b|i)\b/);
    expect(h).not.toContain('"onclick');
    expect(h).toContain("Xuất &lt;nhập&gt; khẩu");
  });
});

describe("thư đã gửi", () => {
  it("gửi tiếp không làm một người nằm ở hai đợt", () => {
    const c = sample();
    putMail(c, mail("m1", "2027-01-01", [to("300", "sent"), to("301", "failed"), to("302", "wait")]));
    takeOver(c, "m1", ["300", "301", "302"]);
    putMail(c, mail("m2", "2027-01-02", [to("301", "sent"), to("302", "unsure")]));
    expect(c.mails!.map((m) => m.to.map((t) => t.id))).toEqual([["300"], ["301", "302"]]);
    expect([lastMail(c, "300")?.id, lastMail(c, "301")?.id, lastMail(c, "302")]).toEqual(["m1", "m2", null]);
  });

  it("email và thư còn nguyên khi cập nhật danh sách, sao lưu và đồng bộ", () => {
    const c = sample();
    setEmail(c, "300", "an@gmail.com");
    putMail(c, mail("m1", "2027-01-01", [to("300", "sent")]));
    applyRoster(c, { code: "", problems: [], sessions: [], students: [{ id: "300", last: "Lê", first: "An", dob: "" }] }, { removeMissing: true, removeSessions: false, joined: "" });
    expect([c.students[0].last, c.students[0].email]).toEqual(["Lê", "an@gmail.com"]);
    expect(fromQll(toQll([c]))![0].mails).toEqual(c.mails);
    const a = record(emptyDoc(), c, "a", 1);
    const other = unflatten(decodeDoc(encodeDoc("x", a)).doc, { id: "x", archived: false });
    expect([other.students.find((s) => s.id === "300")!.email, other.mails]).toEqual(["an@gmail.com", c.mails]);
    putMail(other, mail("m2", "2027-01-03", [to("301", "sent")]));
    putMail(c, mail("m3", "2027-01-02", [to("302", "sent")]));
    const both = merge(record(a, c, "a", 2), record(a, other, "b", 3), "a", 4);
    expect(conflicts(both)).toEqual([]);
    expect(unflatten(both, { id: "x", archived: false }).mails!.map((m) => m.id)).toEqual(["m1", "m3", "m2"]);
  });
});
