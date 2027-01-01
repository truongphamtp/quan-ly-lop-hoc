import { useEffect, useMemo, useState } from "react";
import * as api from "../api";
import { tag } from "../core/mydtu";
import { buildPages, campusChoices, CONTENT_FITS, creditInfo, DAY_PARTS, dayPart, defaultHeader, HOURS, hoursOf, presentCount, readLayout, weekday, type Layout } from "../core/logbook";
import type { ClassRoom, Session } from "../core/types";
import { isoToVn } from "../core/util";
import type { ViewProps } from "./App";
import { contentMode, switchContent } from "../core/syllabus";
import { ModeSelect, SyllabusDialog, type EditClass } from "./Syllabus";
import { accept, Field, NumInput, TextInput, useUi, UploadIcon } from "./kit";

export function LogbookView({ c, update, classes, edit: editClass }: ViewProps & { classes: ClassRoom[]; edit: EditClass }) {
  const [syllabus, setSyllabus] = useState(false);
  const ui = useUi();
  const [lecturer, setLecturer] = useState<string | null>(null);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [custom, setCustom] = useState(false);
  const [error, setError] = useState("");
  const [onlyTaken, setOnlyTaken] = useState(false);
  const [busy, setBusy] = useState(false);

  const loadTemplate = async () => {
    try {
      const t = await api.loadTemplate("logbook");
      setCustom(t.custom);
      setLayout(readLayout(t.sheets[0]));
      setError("");
    } catch (e) {
      setLayout(null);
      setError(api.message(e));
    }
  };
  useEffect(() => {
    void loadTemplate();
    api.loadProfile().then((p) => setLecturer(p.lecturer), () => setLecturer(""));
  }, []);

  const h = defaultHeader(c, lecturer ?? "");
  const credit = creditInfo(c);
  const mode = contentMode(c);
  const scheduled = c.sessions.reduce((t, s) => t + hoursOf(s).length, 0);
  const setHead = (k: "subject" | "subjectCode" | "classCode", v: string) =>
    update((d) => void (d.logbook = { subject: h.subject, subjectCode: h.subjectCode, classCode: h.classCode, [k]: v }));
  const sessions = onlyTaken ? c.sessions.filter((s) => s.taken) : c.sessions;
  const edit = (id: string, f: (s: Session) => void) => update((d) => f(d.sessions.find((s) => s.id === id)!));
  const present = useMemo(() => new Map(c.sessions.map((s) => [s.id, presentCount(c, s)])), [c]);
  const missing = [
    [h.lecturer, "họ tên giảng viên"],
    [h.subject, "tên môn học"],
    [h.subjectCode, "mã môn học"],
    [h.classCode, "lớp"],
  ].filter(([v]) => !v.trim()).map(([, name]) => name);
  const pages = layout ? Math.ceil(sessions.length / layout.rows.length) : 0;
  const tooLong = sessions.filter((s) => (s.content ?? "").length > CONTENT_FITS).length;

  /** Lịch học lặp theo thứ, nên buổi cùng thứ và cùng giờ thường cùng phòng. */
  const samePlace = (s: Session) => c.sessions.filter((x) => x.id !== s.id && !x.campus && !x.room && x.time === s.time && weekday(x.date) === weekday(s.date));
  const source = c.sessions.find((s) => s.campus && samePlace(s).length > 0);
  const fillPlaces = () =>
    update((d) => {
      for (const s of c.sessions) if (s.campus) for (const x of samePlace(s)) {
        const y = d.sessions.find((k) => k.id === x.id)!;
        if (!y.campus && !y.room) Object.assign(y, { campus: s.campus, room: s.room, auto: tag({ campus: s.campus, room: s.room ?? "" }) }); // chép sang, nên MyDTU được sửa lại
      }
    });

  const run = async () => {
    if (!layout) return;
    setBusy(true);
    try {
      const p = await api.saveForm("logbook", `So_dau_bai_${c.code || c.name}.xlsx`, [{ sheet: layout.sheetName, pages: buildPages(c, sessions, h, layout) }]);
      if (p) {
        ui.toast("Đã lưu sổ đầu bài.");
        await api.reveal(p);
      }
    } catch (e) {
      ui.toast(api.message(e), true);
    } finally {
      setBusy(false);
    }
  };

  const upload = async (f: File) => {
    try {
      if (!/\.xlsx$/i.test(f.name)) throw new Error("Mẫu phải là file .xlsx. Nếu trường gửi file .xls, hãy mở bằng Excel và lưu thành .xlsx.");
      readLayout(await api.readSheet(f)); // từ chối ngay nếu không phải mẫu sổ đầu bài
      await api.setTemplate("logbook", f);
      await loadTemplate();
      ui.toast("Đã dùng mẫu mới cho mọi lớp.");
    } catch (e) {
      ui.toast(api.message(e), true);
    }
  };
  const resetTemplate = async () => {
    const ok = await ui.ask({ title: "Dùng lại mẫu có sẵn?", text: "Mẫu bạn đã tải lên sẽ bị xoá khỏi ứng dụng.", ok: "Dùng mẫu có sẵn" });
    if (!ok) return;
    try {
      await api.setTemplate("logbook", null);
      await loadTemplate();
    } catch (e) {
      ui.toast(api.message(e), true);
    }
  };

  return (
    <div className="view stack">
      {syllabus && <SyllabusDialog c={c} update={update} classes={classes} edit={editClass} onClose={() => setSyllabus(false)} />}
      {error && <div className="note bad">Không dùng được mẫu sổ đầu bài: {error}</div>}
      {layout && layout.problems.length > 0 && <div className="note"><ul>{layout.problems.map((p) => <li key={p}>{p}</li>)}</ul></div>}
      <div className="card">
        <div className="grid4">
          <Field label="Họ tên giảng viên" hint="Nhớ cho mọi lớp">
            {lecturer !== null && <TextInput label="Họ tên giảng viên" value={lecturer} onChange={(v) => { setLecturer(v); api.saveProfile((p) => void (p.lecturer = v)).catch((e) => ui.toast(api.message(e), true)); }} />}
          </Field>
          <Field label="Tên môn học"><TextInput label="Tên môn học" value={h.subject} onChange={(v) => setHead("subject", v)} /></Field>
          <Field label="Mã môn học"><TextInput label="Mã môn học" value={h.subjectCode} onChange={(v) => setHead("subjectCode", v)} /></Field>
          <Field label="Lớp"><TextInput label="Lớp" value={h.classCode} onChange={(v) => setHead("classCode", v)} /></Field>
        </div>
        <div className="row credit">
          <span>Số tín chỉ</span>
          <NumInput label="Số tín chỉ" value={credit.credits ?? null} min={1} max={20} allowEmpty onChange={(v) => update((d) => void (v === null ? delete d.credits : (d.credits = v)))} />
          <span className="grow dim">{credit.hours === undefined ? `Môn này chưa có trong danh mục, hãy nhập số tín chỉ. Lịch đang có ${scheduled} giờ.` : `Giờ quy định ${credit.hours} giờ, lịch đang có ${scheduled} giờ.`}</span>
        </div>
      </div>
      <div className="row">
        <button className="primary" disabled={busy || !layout || missing.length > 0 || !sessions.length} onClick={run}>Tạo sổ đầu bài…</button>
        <span className="grow dim">
          {missing.length > 0 ? `Còn thiếu ${missing.join(", ")}.` : `${sessions.length} buổi, ${pages} trang.`}
          {tooLong > 0 && ` ${tooLong} nội dung dài hơn ${CONTENT_FITS} ký tự, có thể không vừa ô khi in.`}
        </span>
        <label className="row"><input type="checkbox" checked={onlyTaken} onChange={(e) => setOnlyTaken(e.target.checked)} /><span>Chỉ các buổi đã điểm danh</span></label>
        {mode && <ModeSelect value={mode} onChange={(m) => update((d) => switchContent(d, m))} />}
        <button className="upload" onClick={() => setSyllabus(true)}><UploadIcon />Điền theo đề cương…</button>
        {source && <button title="Chép địa điểm và phòng sang các buổi còn trống có cùng thứ và cùng giờ" onClick={fillPlaces}>Điền địa điểm cho buổi cùng thứ</button>}
      </div>
      <div className="tablebox">
        <table>
          <thead><tr><th>Buổi</th><th>Thứ</th><th>Ngày</th><th>Buổi giảng</th><th>Thứ tự giờ</th><th>Phòng</th><th>Địa điểm</th><th className="n">Có mặt</th><th style={{ width: "45%" }}>Nội dung bài giảng</th><th>Ghi chú</th></tr></thead>
          <tbody>
            {sessions.map((s) => {
              const n = c.sessions.indexOf(s) + 1;
              const part = dayPart(s);
              const hours = hoursOf(s);
              return (
                <tr key={s.id}>
                  <td>{n}</td><td>{weekday(s.date)}</td><td>{isoToVn(s.date)}</td>
                  <td>{part ? DAY_PARTS[part] : <span className="tag warn" title="Buổi này chưa có giờ học. Sửa buổi trong phần Điểm danh.">Chưa có giờ</span>}</td>
                  <td>
                    <span className="seg hours" role="group" aria-label={`Thứ tự giờ buổi ${n}`}>
                      {HOURS.map((k) => (
                        <button key={k} aria-pressed={hours.includes(k)} className={hours.includes(k) ? "on" : ""} onClick={() => edit(s.id, (x) => void (x.hours = HOURS.filter((y) => (y === k ? !hours.includes(k) : hours.includes(y)))))}>{k}</button>
                      ))}
                    </span>
                  </td>
                  <td><TextInput label={`Phòng buổi ${n}`} style={{ width: 54 }} value={s.room ?? ""} onChange={(v) => edit(s.id, (x) => void (x.room = v))} /></td>
                  <td>
                    <select aria-label={`Địa điểm buổi ${n}`} value={s.campus ?? ""} onChange={(e) => edit(s.id, (x) => void (x.campus = e.target.value))}>
                      <option value="">Chọn…</option>
                      {campusChoices(s.campus).map((x) => <option key={x}>{x}</option>)}
                    </select>
                  </td>
                  <td className="n">{present.get(s.id) ?? <span className="dim">Chưa có</span>}</td>
                  <td className={(s.content ?? "").length > CONTENT_FITS ? "warn" : ""}><TextInput label={`Nội dung buổi ${n}`} style={{ width: "100%", minWidth: 210 }} value={s.content ?? ""} onChange={(v) => edit(s.id, (x) => void (x.content = v))} /></td>
                  <td><TextInput label={`Ghi chú buổi ${n}`} style={{ width: 70 }} value={s.note ?? ""} onChange={(v) => edit(s.id, (x) => void (x.note = v))} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="card row">
        <div className="grow">
          <b>Mẫu đang dùng: {custom ? "mẫu bạn đã tải lên" : "mẫu có sẵn của trường"}</b><br />
          <small>Khi trường đổi mẫu, tải file .xlsx mới lên. Ứng dụng chỉ điền vào các ô trống, không sửa phần khác.</small>
        </div>
        {custom && <button onClick={resetTemplate}>Dùng lại mẫu có sẵn</button>}
        <label className="filebtn">
          <input type="file" accept={accept(".xlsx")} onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f).then(() => void 0); e.target.value = ""; }} />
          <UploadIcon />Tải mẫu mới…
        </label>
      </div>
    </div>
  );
}
