import { useEffect, useMemo, useState } from "react";
import * as api from "../api";
import { plain } from "../core/util";
import { parseTerm } from "../core/term";
import { TermFields } from "./TermPicker";
import { buildRows, fillForm, guessTerm, KINDS, readForms, type FormLayouts, type Row, type RowEdit, type Teacher, type TermInfo } from "../core/statement";
import type { ClassRoom } from "../core/types";
import { useCloud } from "./cloud";
import { accept, Field, NumInput, TextInput, useUi, UploadIcon } from "./kit";

export function KindSelect({ value, onChange, label = "Loại hình" }: { value: string | undefined; onChange: (v: string) => void; label?: string }) {
  return (
    <select aria-label={label} value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
      <option value="">Chọn loại hình…</option>
      {KINDS.map((g) => <optgroup key={g.name} label={g.name}>{g.codes.map((k) => <option key={k}>{k}</option>)}</optgroup>)}
    </select>
  );
}

const TEACHER: [keyof Teacher, string][] = [
  ["lecturer", "Họ tên giảng viên"], ["gvCode", "Mã GV MyDTU"], ["degree", "Học hàm, học vị"], ["position", "Chức vụ"],
  ["phone", "Điện thoại"], ["contract", "Cơ hữu / thỉnh giảng"], ["school", "Trường"], ["faculty", "Đơn vị / Khoa"],
];

/** Phiếu kê khối lượng của cả học kỳ. */
export function StatementView({ termKey, term, classes, edit }: { termKey: string; term: string; classes: ClassRoom[]; edit: (id: string, f: (c: ClassRoom) => void) => void }) {
  const ui = useUi();
  const cloud = useCloud();
  const [profile, setProfile] = useState<api.Profile | null>(null);
  const [forms, setForms] = useState<FormLayouts | null>(null);
  const [custom, setCustom] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const fail = (e: unknown) => ui.toast(api.message(e), true);
  const loadForms = async () => {
    try {
      const t = await api.loadTemplate("statement");
      setCustom(t.custom);
      setForms(readForms(t.sheets));
      setError("");
    } catch (e) {
      setForms(null);
      setError(api.message(e));
    }
  };
  useEffect(() => {
    void loadForms();
    api.loadProfile().then(setProfile, (e) => setError(api.message(e)));
  }, []);

  // Các bản trước lấy nguyên chữ của học kỳ làm khoá.
  const saved = (p: api.Profile): TermInfo | undefined => p.statements[termKey] ?? classes.map((c) => p.statements[plain(c.term)]).find(Boolean);
  const info: TermInfo = (profile && saved(profile)) ?? guessTerm(term);
  const member = (c: ClassRoom) => {
    const link = cloud.syncer?.links.get(c.id);
    const people = new Set(Object.entries(link?.doc.items ?? {}).filter(([k]) => k.startsWith("device/")).map(([, e]) => e.v));
    return { two: c.teachers ? c.teachers === 2 : people.size > 1, owner: !link || link.owned };
  };
  const { teaching, grading } = useMemo(() => buildRows(classes, info.rows, member), [classes, info, cloud]);
  if (!profile) return error ? <div className="note bad">{error}</div> : null;

  const change = (f: (p: api.Profile) => void) => {
    const next = JSON.parse(JSON.stringify(profile)) as api.Profile;
    f(next);
    setProfile(next);
    api.saveProfile(f).catch(fail);
  };
  const changeTerm = (f: (t: TermInfo) => void) => change((p) => f((p.statements[termKey] ??= saved(p) ?? guessTerm(term))));
  const setRow = (key: string, patch: RowEdit) => changeTerm((t) => void (t.rows[key] = { ...t.rows[key], ...patch }));
  const reset = (key: string, k: keyof RowEdit) => changeTerm((t) => void delete t.rows[key]?.[k]);

  const used = [...teaching, ...grading].filter((r) => !r.off);
  const missing = TEACHER.filter(([k]) => !profile[k].trim()).map(([, name]) => name);
  const problems = [
    ...(missing.length ? [`Chưa nhập: ${missing.join(", ")}.`] : []),
    ...(info.semester.trim() && info.year.trim() ? [] : ["Chưa nhập học kỳ, năm học."]),
    ...teaching.filter((r) => !r.off && r.part < 0).map((r) => `Lớp ${r.subject} ${r.classes} chưa chọn loại hình nên chưa được kê.`),
    ...used.filter((r) => !r.code || !r.number || !r.subject).map((r) => `Lớp ${r.subject || r.classes}: thiếu mã môn hoặc tên môn. Nhập trong tab Sổ đầu bài của lớp.`),
    ...grading.filter((r) => !r.off && r.qty === null).map((r) => `${r.subject} ${r.classes}: nhập số lượng bài ${r.what.toLowerCase()} (tính theo số nhóm).`),
    ...grading.filter((r) => !r.off && r.part === 1 && !r.date).map((r) => `${r.subject} ${r.classes}: chưa nhập ngày thi.`),
    ...teaching.filter((r) => !r.off && r.part >= 0 && info.rows[r.key]?.planned === undefined && r.credits === undefined).map((r) => `${r.subject} ${r.classes}: chưa biết số tín chỉ nên giờ quy định đang lấy gần theo lịch. Nhập số tín chỉ trong bảng.`),
    ...teaching.filter((r) => !r.off && r.part >= 0 && r.scheduled > 0 && info.rows[r.key]?.planned === undefined && Math.abs(r.scheduled - r.planned) > 7.5).map((r) => `${r.subject} ${r.classes}: lịch có ${r.scheduled} giờ nhưng giờ quy định đang lấy ${r.planned}. Sửa lại nếu không đúng.`),
    ...teaching.filter((r) => !r.off && r.part >= 0 && r.planned !== r.actual).map((r) => `${r.subject} ${r.classes}: giờ thực tế (${r.actual}) khác giờ quy định (${r.planned}).`),
  ].filter((x, i, all) => all.indexOf(x) === i);

  const run = async () => {
    if (!forms) return;
    if (problems.length && !(await ui.ask({ title: "Vẫn xuất phiếu kê?", text: <ul className="plainlist">{problems.map((p) => <li key={p}>{p}</li>)}</ul>, ok: "Vẫn xuất" }))) return;
    setBusy(true);
    try {
      const p = await api.saveForm("statement", `Phieu_ke_${(term || "hoc_ky").replace(/[\s/\\:]+/g, "_")}.xlsx`, [
        // Mẫu KL 05 ghi họ tên bằng chữ in hoa.
        fillForm(forms.teaching, teaching, { ...profile, lecturer: profile.lecturer.toUpperCase() }, info, []),
        fillForm(forms.grading, grading, profile, info, ["qty"]),
      ]);
      if (p) {
        ui.toast("Đã lưu phiếu kê.");
        await api.reveal(p);
      }
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const fromOld = async (f: File) => {
    try {
      const { grading: g, teaching: t } = readForms(await api.readWorkbook(f));
      const found = { ...t.found, ...g.found };
      if (!Object.keys(found).length) return ui.toast("Phiếu này chưa điền thông tin giảng viên.", true);
      change((p) => void Object.assign(p, found));
      ui.toast("Đã lấy thông tin giảng viên từ phiếu cũ.");
    } catch (e) {
      fail(e);
    }
  };
  const upload = async (f: File) => {
    try {
      if (!/\.xlsx$/i.test(f.name)) throw new Error("Mẫu phải là file .xlsx.");
      readForms(await api.readWorkbook(f));
      await api.setTemplate("statement", f);
      await loadForms();
      ui.toast("Đã dùng mẫu phiếu kê mới.");
    } catch (e) {
      fail(e);
    }
  };
  const filePick = (label: string, f: (x: File) => Promise<void>) => (
    <label className="filebtn">
      <input type="file" accept={accept(".xlsx")} onChange={(e) => { const x = e.target.files?.[0]; if (x) void f(x); e.target.value = ""; }} />
      <UploadIcon />{label}
    </label>
  );

  const number = (r: Row, k: "qty" | "planned" | "actual", label: string) => (
    <span className="row edit">
      <NumInput label={`${label} ${r.subject} ${r.classes}${r.key[0] === "t" ? "" : ` ${r.what}`}`} value={r[k]} min={0} max={9999} allowEmpty={r[k] === null} disabled={r.off} onChange={(v) => v !== null && setRow(r.key, { [k]: v })} />
      {info.rows[r.key]?.[k] !== undefined && <button className="icon" title="Dùng lại số tự tính" aria-label={`Dùng lại số tự tính cho ${label.toLowerCase()} ${r.subject} ${r.classes}`} onClick={() => reset(r.key, k)}>↺</button>}
    </span>
  );
  const on = (r: Row) => <input type="checkbox" aria-label={`Kê ${r.what} ${r.subject} ${r.classes}`} checked={!r.off} onChange={(e) => setRow(r.key, { off: !e.target.checked })} />;

  return (
    <div className="view stack">
      {error && <div className="note bad">{error}</div>}
      <div className="card stack">
        <div className="row"><h3 className="grow">Thông tin trên phiếu</h3>{filePick("Lấy từ phiếu cũ…", fromOld)}</div>
        <div className="gridteacher">
          {TEACHER.map(([k, name]) => (
            <Field key={k} label={name}><TextInput label={name} value={profile[k]} onChange={(v) => change((p) => void (p[k] = v))} /></Field>
          ))}
          <TermFields value={{ semester: parseTerm(`hk ${info.semester}`).semester, year: info.year }} onChange={(x) => changeTerm((t) => void Object.assign(t, x))} />
        </div>
      </div>
      <div className="row">
        <button className="primary" disabled={busy || !forms || !used.some((r) => r.part >= 0)} onClick={run}>Xuất phiếu kê…</button>
        <span className="grow dim">{problems.length ? `Còn ${problems.length} chỗ cần xem lại.` : "Đã đủ thông tin."}</span>
      </div>
      {problems.length > 0 && <div className="note"><ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul></div>}
      <h3>Khối lượng giảng dạy, hướng dẫn (KL 05)</h3>
      <div className="tablebox">
        <table>
          <thead><tr><th>Kê</th><th>Mã môn</th><th>Lớp</th><th style={{ width: "40%" }}>Tên học phần</th><th>Loại hình</th><th>Số TC</th><th>2 người dạy</th><th>SLSV</th><th>Giờ quy định</th><th>Giờ thực tế</th></tr></thead>
          <tbody>
            {teaching.map((r) => (
              <tr key={r.key}>
                <td>{on(r)}</td><td>{r.code} {r.number}</td><td>{r.classes}</td><td>{r.subject}</td>
                <td><KindSelect label={`Loại hình ${r.subject} ${r.classes}`} value={r.what} onChange={(v) => edit(r.classId, (c) => void (c.kind = v || undefined))} /></td>
                <td><NumInput label={`Số tín chỉ ${r.subject} ${r.classes}`} value={r.credits ?? null} min={1} max={20} allowEmpty onChange={(v) => edit(r.classId, (c) => void (v === null ? delete c.credits : (c.credits = v)))} /></td>
                <td className="c"><input type="checkbox" aria-label={`2 người dạy ${r.subject} ${r.classes}`} checked={r.two} onChange={(e) => edit(r.classId, (c) => void (c.teachers = e.target.checked ? 2 : 1))} /></td>
                <td>{number(r, "qty", "SLSV")}</td><td>{number(r, "planned", "Giờ quy định")}</td><td>{number(r, "actual", "Giờ thực tế")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <small>Giờ quy định là 15 giờ cho 1 tín chỉ, riêng Tranh tài giải pháp 396, 496 là 45 giờ. Số tín chỉ lấy theo mã môn và loại hình; xoá trống để dùng lại số của danh mục. Giờ thực tế bằng giờ quy định, lớp nào khác thì sửa ngay trong bảng.</small>
      <h3>Khối lượng chấm bài (KL 06)</h3>
      <div className="tablebox">
        <table>
          <thead><tr><th>Kê</th><th>Mã môn</th><th>Lớp</th><th style={{ width: "40%" }}>Tên học phần</th><th>Nội dung chấm</th><th>Ngày thi</th><th>Số lượng</th></tr></thead>
          <tbody>
            {grading.map((r) => (
              <tr key={r.key}>
                <td>{on(r)}</td><td>{r.code} {r.number}</td><td>{r.classes}</td><td>{r.subject}</td><td>{r.what}</td>
                <td><input type="date" aria-label={`Ngày thi ${r.what} ${r.subject} ${r.classes}`} disabled={r.off} value={r.date} onChange={(e) => setRow(r.key, { date: e.target.value })} /></td>
                <td>{number(r, "qty", "Số lượng")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <small>Lớp hai người dạy được chia đôi số sinh viên, người lẻ giao ngẫu nhiên cho một trong hai. Sửa được ngay trong bảng.</small>
      <div className="card row">
        <div className="grow"><b>Mẫu đang dùng: {custom ? "mẫu bạn đã tải lên" : "mẫu có sẵn của trường"}</b><br /><small>Phần dành cho Ban Đào tạo và phần ký tên được để trống.</small></div>
        {custom && <button onClick={() => void api.setTemplate("statement", null).then(loadForms, fail)}>Dùng lại mẫu có sẵn</button>}
        {filePick("Tải mẫu mới…", upload)}
      </div>
    </div>
  );
}
