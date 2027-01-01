import { useEffect, useRef, useState } from "react";
import * as api from "../api";
import { applyPlaces, compact, findClass, looksWrong, ownPlaces, readDate, tidyCode, updateClass, type Fetched, type Places } from "../core/mydtu";
import { createClass, defaultRules, makeColumn } from "../core/classroom";
import { diffRoster, parseRoster } from "../core/roster";
import { findSubject, kindOf } from "../core/subjects";
import { addColumns, applySyllabus, hasSyllabus, sameSubject, similarClass, type Syllabus } from "../core/syllabus";
import { defaultTerm, termLabel } from "../core/term";
import type { ClassRoom } from "../core/types";
import { baseName, today } from "../core/util";
import { look, Stopped, Visit, type PortalClass } from "../mydtu";
import { Modal } from "./kit";
import { readSyllabus, savedMode } from "./Syllabus";
import { TermPicker } from "./TermPicker";

interface Ready {
  f: Fetched;
  places: Places;
  /** Chỗ hai trang của MyDTU ghi lịch khác nhau. */
  differ?: string[];
  /** Thay cả phòng người dùng tự nhập. */
  replace?: boolean;
  syllabus?: Syllabus;
  /** Đề cương mượn của lớp cùng môn, hoặc chưa được duyệt. */
  note?: string;
  on: boolean;
}
/** Những thay đổi người dùng đã xem và bấm nhận. */
export interface Taken {
  created: ClassRoom[];
  edits: { id: string; edit: (c: ClassRoom) => void }[];
  /** File nhập điểm CLASS_…, theo mã lớp trong ứng dụng. */
  forms: { id: string; file: File }[];
}

/** Lớp mới lấy tên, loại hình theo danh mục và mượn đề cương của lớp cùng môn, như khi tạo lớp bằng file. */
function build(r: Ready, term: string, classes: ClassRoom[], syllabuses: Syllabus[]): ClassRoom {
  const { f } = r;
  const kind = kindOf(f.code);
  const s = syllabuses.find((x) => x.code && sameSubject(x, f.code)) ?? r.syllabus ?? similarClass(classes, f.code, kind, term)?.syllabus;
  const columns = [makeColumn("Chuyên cần", 10, "attendance")];
  if (s) addColumns(columns, s.items.filter((x) => !x.school));
  const c = createClass({ name: findSubject(f.code)?.name || f.name || f.code, code: f.code, term, roster: f.roster, kind, columns, rules: defaultRules() });
  if (s) applySyllabus(c, s, { items: [], content: true, overwrite: false, mode: savedMode() });
  applyPlaces(c, r.places);
  return c;
}

export function MyDtuDialog({ classes, onTake, onClose }: { classes: ClassRoom[]; onTake: (t: Taken) => void; onClose: () => void }) {
  const [term, setTerm] = useState(() => defaultTerm(classes.find((c) => !c.archived)?.term ?? ""));
  const [signedIn, setSignedIn] = useState(false);
  const [found, setFound] = useState<(PortalClass & { on: boolean })[] | null>(null);
  const [ready, setReady] = useState<Ready[]>([]);
  const [syllabuses, setSyllabuses] = useState<Syllabus[]>([]);
  const [forms, setForms] = useState<File[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [saying, setSaying] = useState("");
  const visit = useRef<Visit | null>(null);
  const working = !!saying;

  const fail = (e: unknown) => {
    if (!(e instanceof Stopped)) setErrors((x) => [...x, api.message(e)]);
  };
  const run = async (job: (v: Visit) => Promise<void>) => {
    const v = new Visit(setSaying);
    visit.current = v;
    setErrors([]);
    setSaying("Đang kết nối MyDTU…");
    try {
      await job(v);
    } catch (e) {
      fail(e);
    } finally {
      await receive(v.extra);
      visit.current = null;
      setSaying("");
    }
  };

  useEffect(() => {
    api.mydtu.open().catch(fail);
    return () => {
      if (visit.current) visit.current.stopped = true;
    };
  }, []);

  /** Nhận file người dùng tự bấm tải trong cửa sổ MyDTU. */
  const receive = async (files: File[]) => {
    for (const file of files) {
      try {
        if (/\.docx?$/i.test(file.name)) {
          const s = await readSyllabus(file);
          setSyllabuses((x) => [s, ...x.filter((y) => y.code !== s.code)]);
        } else if (/^CLASS[_ ]/i.test(file.name)) setForms((x) => [...x.filter((y) => y.name !== file.name), file]);
        else {
          const roster = parseRoster(await api.readSheet(file), file.name);
          const p = await look().catch(() => null);
          const code = tidyCode(roster.code || p?.className.split(" - ")[0] || "");
          if (!code) throw new Error("không biết file này của lớp nào.");
          const dates = (p?.dates ?? []).map(readDate).filter((x) => x !== null);
          keep([{ f: { code, name: "", roster: { ...roster, code }, dates }, places: new Map(), on: true }]);
        }
      } catch (e) {
        fail(new Error(`${baseName(file.name)}: ${api.message(e)}`));
      }
    }
  };
  const keep = (list: Ready[]) =>
    setReady((x) => [...x.filter((y) => !list.some((z) => compact(z.f.code) === compact(y.f.code))), ...list]);

  // Trong lúc rảnh: chờ người dùng đăng nhập và nhận file họ tự tải. Khi ứng dụng đang tự đọc thì để yên.
  const busy = useRef(false);
  useEffect(() => {
    if (working) return;
    let live = true;
    const tick = async () => {
      if (busy.current) return;
      busy.current = true;
      try {
        const p = await look();
        if (!live) return;
        if (p) setSignedIn(p.signedIn);
        const files = await api.mydtu.files();
        if (files.length) await receive(files);
      } catch {
        if (live) setSignedIn(false); // cửa sổ MyDTU đã đóng
      } finally {
        busy.current = false;
      }
    };
    const t = setInterval(tick, 1200);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [working]);

  const list = () => run(async (v) => {
    void api.mydtu.back();
    const all = await v.classes(term);
    setFound(all.map((x) => ({ ...x, on: !!x.classId })));
    if (!all.length) setErrors(["MyDTU không có lớp nào trong học kỳ này."]);
  });
  // Đăng nhập xong thì lấy danh sách lớp luôn, không bắt người dùng bấm thêm.
  useEffect(() => {
    if (signedIn && !found && !working) void list();
  }, [signedIn]);

  const fetchAll = (which: PortalClass[]) => run(async (v) => {
    const got: Fetched[] = [];
    const plans = new Map<string, NonNullable<Awaited<ReturnType<Visit["syllabus"]>>>>();
    for (const c of which) {
      try {
        got.push(await v.one(c));
      } catch (e) {
        if (v.stopped || !(await look())?.signedIn) throw e;
        fail(e);
      }
    }
    if (!got.length) return;
    for (const c of which.filter((x) => got.some((f) => f.code === x.code))) {
      // Lớp đang có đề cương rồi thì để yên, có thể người dùng đã sửa.
      if (hasSyllabus(findClass(classes, c.code, term)?.syllabus)) continue;
      const s = await v.syllabus(c).catch((e) => {
        if (v.stopped) throw e;
        fail(e);
      });
      if (s) plans.set(c.code, s);
    }
    // Không đọc được phòng thì vẫn nhận được sinh viên và lịch.
    const book = await v.places(got).catch((e) => void fail(e));
    keep(got.map((f) => {
      const old = findClass(classes, f.code, term);
      const own = plans.get(f.code);
      const twins = [...plans].filter(([code, x]) => sameSubject(x.syllabus, f.code) && kindOf(code) === kindOf(f.code)).map(([, x]) => x);
      const full = twins.filter((x) => hasSyllabus(x.syllabus));
      const plan = hasSyllabus(own?.syllabus) ? own : (full.find((x) => x.approved) ?? full[0] ?? own);
      const syllabus = hasSyllabus(old?.syllabus) ? undefined : plan?.syllabus;
      const note = !syllabus ? "" : !hasSyllabus(syllabus) ? "đề cương trên MyDTU chưa có nội dung" : plan !== own ? "đề cương của lớp cùng môn" : own!.approved ? "có đề cương" : "có đề cương, chưa duyệt trên MyDTU";
      return { f, places: book?.places(f) ?? new Map(), differ: book?.differences(f), syllabus, note, on: !old || !looksWrong(old, f.roster) };
    }));
  });
  const current = async () => {
    const p = await look().catch(() => null);
    if (!p?.classId || !p.semesterId || !p.className) return setErrors(["Hãy mở trang Điểm danh của một lớp trong cửa sổ MyDTU trước."]);
    const [code, ...name] = p.className.split(" - ");
    await fetchAll([{ code: tidyCode(code), name: name.join(" - "), classId: p.classId, semesterId: p.semesterId }]);
  };

  const picked = found?.filter((x) => x.on) ?? [];
  const taking = ready.filter((x) => x.on);
  const owner = (file: File) => {
    const code = file.name.match(/^CLASS[_ ]((?:[A-Za-z]+-)*[A-Za-z]+\s?\d+[A-Za-z0-9 ]*)/i)?.[1] ?? "";
    return code ? findClass(classes, code, term) : undefined;
  };
  const forSyllabus = (s: Syllabus) => classes.filter((c) => !c.archived && s.code && sameSubject(s, c.code) && findClass([c], c.code, term));
  const usable = taking.length > 0 || forms.some(owner) || syllabuses.some((s) => forSyllabus(s).length);

  const take = () => {
    const out: Taken = { created: [], edits: [], forms: forms.flatMap((file) => (owner(file) ? [{ id: owner(file)!.id, file }] : [])) };
    for (const r of taking) {
      const old = findClass(classes, r.f.code, term);
      if (old) out.edits.push({ id: old.id, edit: (c) => {
        updateClass(c, r.f, r.places, today(), r.replace);
        // Chỉ nội dung các buổi còn trống; cột điểm của lớp đang dùng không tự đổi.
        if (r.syllabus && !hasSyllabus(c.syllabus)) applySyllabus(c, r.syllabus, { items: [], content: true, overwrite: false, mode: savedMode() });
      } });
      else out.created.push(build(r, term, [...classes, ...out.created], syllabuses));
    }
    // Lớp đang có chỉ nhận nội dung buổi; cột điểm do người dùng quyết định trong “Điền theo đề cương”.
    for (const s of syllabuses) for (const c of forSyllabus(s)) out.edits.push({ id: c.id, edit: (d) => applySyllabus(d, s, { items: [], content: true, overwrite: false, mode: savedMode() }) });
    void api.mydtu.close();
    onTake(out);
  };

  const describe = (r: Ready) => {
    const old = findClass(classes, r.f.code, term);
    const { students, sessions } = r.f.roster;
    const known = [...r.places.values()].filter((p) => p).length;
    const rooms = known ? `, biết phòng ${known}/${sessions.length} buổi` : sessions.length ? ", chưa có phòng" : "";
    const plan = r.note ? `, ${r.note}` : "";
    if (!old) return `${students.length} sinh viên, ${sessions.length} buổi${rooms}${plan}`;
    const d = diffRoster(old, r.f.roster);
    const parts = [d.added.length && `thêm ${d.added.length} sinh viên`, d.removed.length && `${d.removed.length} người huỷ lớp`, d.restored.length && `${d.restored.length} người quay lại`, d.changed.length && `${d.changed.length} người đổi thông tin`,
      d.newSessions.length && `thêm ${d.newSessions.length} buổi`, d.retimed.length && `đổi giờ ${d.retimed.length} buổi`, d.goneSessions.length && `bỏ ${d.goneSessions.length} buổi chưa có dữ liệu`].filter(Boolean);
    return `${parts.join(", ") || "Sinh viên và lịch không đổi"}${rooms}${plan}`;
  };

  return (
    <Modal
      wide
      title="Lấy dữ liệu từ MyDTU"
      onClose={onClose}
      footer={
        <>
          <span className="grow dim">{saying}</span>
          {working ? <button className="quiet" onClick={() => void (visit.current && (visit.current.stopped = true))}>Dừng</button> : <button className="quiet" onClick={onClose}>Đóng</button>}
          {!ready.length && <button className={usable ? undefined : "primary"} disabled={working || !picked.length} onClick={() => fetchAll(picked)}>Lấy dữ liệu {picked.length > 0 ? `${picked.length} lớp` : ""}</button>}
          {(ready.length > 0 || usable) && <button className="primary" disabled={working || !usable} onClick={take}>Nhận vào ứng dụng</button>}
        </>
      }
    >
      <div className="stack">
        {!signedIn && !working && (
          <div className="note row">
            <span className="grow">Hãy đăng nhập trong cửa sổ MyDTU vừa mở. Ứng dụng không đọc và không lưu mật khẩu của bạn.</span>
            <button onClick={() => void api.mydtu.open().catch(fail)}>Mở cửa sổ MyDTU</button>
          </div>
        )}
        {errors.map((e, i) => <div className="note bad" key={i}>{e}</div>)}
        <div className="grid2"><TermPicker term={term} onChange={(t) => { setTerm(t); setFound(null); setReady([]); }} /></div>
        {signedIn && !found && !working && <div className="row"><button onClick={list}>Tìm lớp của {termLabel(term)}</button></div>}
        {found && found.length > 0 && !ready.length && (
          <div className="card stack">
            <h3>Lớp trên MyDTU</h3>
            {found.map((x, i) => (
              <label className="row" key={x.code + i}>
                <input type="checkbox" checked={x.on} disabled={working || !x.classId} onChange={(e) => setFound(found.map((y, j) => (i === j ? { ...y, on: e.target.checked } : y)))} />
                <span className="grow"><b>{x.code}</b> {x.name}</span>
                <small>{!x.classId ? "Không tìm thấy trang của lớp" : findClass(classes, x.code, term) ? "Đã có, sẽ cập nhật" : "Lớp mới"}</small>
              </label>
            ))}
          </div>
        )}
        {ready.length > 0 && (
          <div className="card stack">
            <h3>Xem lại trước khi nhận</h3>
            {ready.map((r) => {
              const old = findClass(classes, r.f.code, term);
              const own = old ? ownPlaces(old, r.places) : [];
              return (
                <div key={r.f.code}>
                <label className="row">
                  <input type="checkbox" checked={r.on} disabled={working} onChange={(e) => setReady(ready.map((y) => (y === r ? { ...y, on: e.target.checked } : y)))} />
                  <span className="grow"><b>{r.f.code}</b> {old?.name ?? findSubject(r.f.code)?.name ?? r.f.name}<br /><small>{describe(r)}</small>{r.differ?.map((x) => <span key={x}><br /><small style={{ color: "var(--red)" }}>{x}</small></span>)}{old && looksWrong(old, r.f.roster) && <><br /><small style={{ color: "var(--red)" }}>Quá nửa sinh viên đang học không có trong danh sách mới. Kiểm tra lại rồi mới chọn.</small></>}</span>
                  <small>{old ? "Cập nhật" : "Lớp mới"}</small>
                </label>
                {own.length > 0 && (
                  <label className="row" style={{ marginLeft: 24 }}>
                    <input type="checkbox" checked={!!r.replace} disabled={working || !r.on} onChange={(e) => setReady(ready.map((y) => (y === r ? { ...y, replace: e.target.checked } : y)))} />
                    <small className="grow">Thay {own.length} chỗ bạn tự nhập khác với MyDTU ({own.slice(0, 4).join("; ")}{own.length > 4 ? "; …" : ""})</small>
                  </label>
                )}
                </div>
              );
            })}
            <small>Điểm danh và điểm được giữ nguyên. Buổi đã chọn địa điểm mà chưa có phòng sẽ được điền theo MyDTU.</small>
          </div>
        )}
        {syllabuses.map((s) => <div className="note ok" key={s.code + s.title}>Đã nhận đề cương {s.code || s.title}: {forSyllabus(s).length + ready.filter((r) => r.on && !findClass(classes, r.f.code, term) && sameSubject(s, r.f.code)).length} lớp cùng môn sẽ dùng.</div>)}
        {forms.map((f) => <div className={"note " + (owner(f) ? "ok" : "bad")} key={f.name}>{owner(f) ? `Đã nhận file nhập điểm ${f.name}, sẽ đưa vào phần Xuất điểm của lớp.` : `${f.name}: chưa có lớp này trong ứng dụng.`}</div>)}
        {signedIn && !working && (
          <div className="card stack">
            <h3>Lấy thêm thủ công</h3>
            <p className="dim">Trong lúc hộp này mở, bấm tải file nào trong cửa sổ MyDTU thì ứng dụng tự nhận file đó: danh sách lớp (DiemDanh_…), đề cương Word, file nhập điểm (CLASS_…).</p>
            <div className="row"><button onClick={() => void current()}>Lấy lớp đang mở trên MyDTU</button></div>
          </div>
        )}
      </div>
    </Modal>
  );
}
