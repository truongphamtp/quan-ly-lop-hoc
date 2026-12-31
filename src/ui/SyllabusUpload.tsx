import { useEffect, useRef, useState } from "react";
import * as api from "../api";
import { compact } from "../core/mydtu";
import { sameSubject } from "../core/syllabus";
import { makeDraft, planFor, planText, steps, termNote, weightProblems, WEIGHTS, type Draft, type OnPage } from "../core/syllabusUpload";
import { termKey } from "../core/term";
import type { ClassRoom } from "../core/types";
import { isoToVn, today } from "../core/util";
import { look, Stopped, Visit, type PortalClass } from "../mydtu";
import { SyllabusWriter } from "../mydtuSyllabus";
import { FileDrop, Modal, NumInput } from "./kit";
import { subjectOf } from "./Syllabus";

interface Job {
  on: boolean;
  at?: { portal: PortalClass; now: OnPage };
  problem?: string;
  done?: string;
}

const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
const red = { color: "var(--red)" };

/** Đưa đề cương Word lên MyDTU: xem trước từng lớp, người dùng duyệt rồi ứng dụng mới lưu. */
export function SyllabusUploadDialog({ c, classes, file, ids = [c.id], onClose }: { c: ClassRoom; classes: ClassRoom[]; file?: File; ids?: string[]; onClose: () => void }) {
  const all = classes.filter((x) => x.id === c.id || (!x.archived && !!x.code && !!subjectOf(c) && subjectOf(x) === subjectOf(c) && termKey(x.term) === termKey(c.term)));
  const [jobs, setJobs] = useState<Record<string, Job>>(() => Object.fromEntries(all.map((x) => [x.id, { on: ids.includes(x.id) }])));
  const [d, setD] = useState<Draft | null>(null);
  const [clos, setClos] = useState("");
  const [conts, setConts] = useState("");
  const [note, setNote] = useState("");
  const [signedIn, setSignedIn] = useState(false);
  const [saying, setSaying] = useState("");
  const [error, setError] = useState("");
  const [old, setOld] = useState<string[]>([]);
  const visit = useRef<Visit | null>(null);
  const working = !!saying;
  const patch = (id: string, p: Partial<Job>) => setJobs((l) => ({ ...l, [id]: { ...l[id], ...p } }));

  useEffect(() => () => void (visit.current && (visit.current.stopped = true)), []);
  useEffect(() => {
    if (d) api.mydtu.open().catch((e) => setError(api.message(e)));
  }, [!d]);
  useEffect(() => {
    if (working || !d) return;
    const t = setInterval(() => void look().then((p) => p && setSignedIn(p.signedIn)).catch(() => setSignedIn(false)), 1200);
    return () => clearInterval(t);
  }, [working, !d]);

  const load = async (f: File) => {
    try {
      const raw = await api.readWord(f);
      const x = makeDraft(f.name, raw, await api.wordHtml(f));
      setD(x);
      setClos(x.clos.join("\n"));
      setConts(x.conts.join("\n"));
      setNote(termNote(raw.join(" "), c.term));
      setJobs((l) => Object.fromEntries(Object.entries(l).map(([id, j]) => [id, { on: j.on }])));
      setError("");
    } catch (e) {
      setD(null);
      setError(api.message(e));
    }
  };

  // Đến từ hộp “Lấy từ đề cương”: dùng luôn file vừa chọn.
  useEffect(() => void (file && load(file)), []);

  const draft: Draft | null = d && { ...d, clos: lines(clos), conts: lines(conts) };
  const problems = draft ? weightProblems(draft.weights) : [];
  const wrongSubject = !!draft && !sameSubject(draft.syllabus, subjectOf(c));
  const plans = Object.fromEntries(all.map((x) => [x.id, draft && jobs[x.id].at && !jobs[x.id].at!.now.approved ? planFor(draft, jobs[x.id].at!.now, x) : null]));
  const picked = all.filter((x) => jobs[x.id].on && !jobs[x.id].done);
  const queue = picked.filter((x) => plans[x.id] && steps(plans[x.id]!) > 0);
  const checked = picked.length > 0 && picked.every((x) => jobs[x.id].at);
  const blocked = !draft || problems.length > 0 || wrongSubject;

  const run = async (job: (v: Visit) => Promise<void>) => {
    const v = new Visit(setSaying);
    visit.current = v;
    setError("");
    setSaying("Đang kết nối MyDTU…");
    try {
      await job(v);
    } catch (e) {
      if (!(e instanceof Stopped)) setError(api.message(e));
    } finally {
      visit.current = null;
      setSaying("");
      void api.mydtu.back().catch(() => {});
    }
  };

  const check = () => run(async (v) => {
    void api.mydtu.back();
    const portals = await v.classes(c.term);
    if (v.syllabusClosed) throw new Error("MyDTU ghi đã hết hạn nhập đề cương của học kỳ này.");
    const w = new SyllabusWriter(v, setSaying);
    for (const x of picked) {
      const portal = portals.find((p) => p.classId && compact(p.code) === compact(x.code));
      if (!portal) {
        patch(x.id, { on: false, problem: "MyDTU không có lớp này trong học kỳ." });
        continue;
      }
      const now = await w.read(portal);
      patch(x.id, { at: { portal, now }, on: !now.approved, problem: now.approved ? "Đề cương đã được duyệt, ứng dụng không sửa." : undefined });
    }
  });

  const save = () => run(async (v) => {
    const w = new SyllabusWriter(v, setSaying);
    for (const x of queue) {
      const { portal } = jobs[x.id].at!;
      try {
        const failed = await w.write(portal, draft!, plans[x.id]!, async (html) => {
          const path = await api.keepSyllabus(`${x.code} ${today()}`, html);
          setOld((l) => [...l, path]);
        });
        patch(x.id, { done: `Đã lưu, đã đối chiếu.${failed.length ? ` Còn ${failed.length}/${plans[x.id]!.lessons.length} bài giảng chưa nhập được vì MyDTU không cho chọn ngày: ${failed.map(isoToVn).join(", ")}.` : ""}`, on: false });
      } catch (e) {
        // Có thể đã lưu được một phần: phải kiểm tra lại mới làm tiếp được.
        patch(x.id, { at: undefined, problem: e instanceof Stopped ? "Đã dừng giữa chừng. Bấm Kiểm tra để xem phần còn lại." : api.message(e) });
        throw e;
      }
    }
  });

  return (
    <Modal
      wide
      title="Đưa đề cương lên MyDTU"
      onClose={onClose}
      footer={
        <>
          <span className="grow dim">{saying}</span>
          {working ? <button className="quiet" onClick={() => void (visit.current && (visit.current.stopped = true))}>Dừng</button> : <button className="quiet" onClick={onClose}>Đóng</button>}
          {checked && !working && <button disabled={!signedIn} onClick={check}>Kiểm tra lại</button>}
          {checked
            ? <button className="primary" disabled={working || !signedIn || blocked || !queue.length} onClick={save}>Lưu lên MyDTU cho {queue.length} lớp</button>
            : <button className="primary" disabled={working || !signedIn || blocked || !picked.length} onClick={check}>Kiểm tra {picked.length} lớp</button>}
        </>
      }
    >
      <div className="stack">
        {!working && (
          <FileDrop accept=".doc,.docx" onFiles={([f]) => load(f)}>
            {d ? <b>{d.fileName}. Bấm để chọn file khác.</b> : "Kéo file đề cương (.doc, .docx) vào đây, hoặc bấm để chọn"}
          </FileDrop>
        )}
        {error && <div className="note bad">{error}</div>}
        {draft && !signedIn && !working && (
          <div className="note row">
            <span className="grow">Hãy đăng nhập trong cửa sổ MyDTU vừa mở.</span>
            <button onClick={() => void api.mydtu.open().catch((e) => setError(api.message(e)))}>Mở cửa sổ MyDTU</button>
          </div>
        )}
        {wrongSubject && <div className="note bad">Đề cương này là của môn {draft!.syllabus.code}, còn lớp đang mở là {subjectOf(c)}.</div>}
        {note && <div className="note bad">File Word ghi “{note}”, khác học kỳ của lớp. Hãy sửa trong Word rồi chọn lại, vì nội dung được đưa lên nguyên văn.</div>}
        {draft && (
          <>
            <div className="card stack">
              <h3>Lớp sẽ nhập</h3>
              {all.map((x) => {
                const j = jobs[x.id];
                const p = plans[x.id];
                return (
                  <label className="row" key={x.id}>
                    <input type="checkbox" checked={j.on} disabled={working || !!j.done || !!j.at?.now.approved} onChange={(e) => patch(x.id, { on: e.target.checked })} />
                    <span className="grow">
                      {x.code} <span className="dim">{x.name}</span>
                      {j.done && <><br /><small>{j.done}</small></>}
                      {j.problem && !j.done && <><br /><small style={red}>{j.problem}</small></>}
                      {p && !j.done && <><br /><small>{steps(p) ? `Sẽ lưu: ${planText(p)}.` : "MyDTU đã có đủ, không cần lưu gì."}</small></>}
                      {p && !j.done && p.notes.map((n) => <span key={n}><br /><small>{n}</small></span>)}
                    </span>
                  </label>
                );
              })}
              <small>Ứng dụng xem lớp đang có gì trước, chưa lưu. Bạn bấm “Lưu lên MyDTU” thì ứng dụng mới lưu từng phần rồi mở lại để đối chiếu; thấy lệch thì dừng.</small>
            </div>
            <div className="card stack">
              <h3>Tỷ lệ điểm</h3>
              {WEIGHTS.map((w) => (
                <label className="row" key={w.id}>
                  <span className="grow">{w.label}</span>
                  <NumInput label={w.label} value={draft.weights[w.id]} min={0} max={100} onChange={(v) => !working && setD({ ...d!, weights: { ...d!.weights, [w.id]: v ?? 0 } })} />
                  <span className="dim">%</span>
                </label>
              ))}
              {draft.unknown.length > 0 && <div className="note">Chưa biết các cột này thuộc ô nào, hãy tự nhập: {draft.unknown.join(", ")}.</div>}
              {problems.map((p) => <div className="note bad" key={p}>{p}</div>)}
            </div>
            <div className="card stack">
              <h3>Chuẩn đầu ra (CLO), mỗi dòng một CLO</h3>
              <textarea aria-label="Chuẩn đầu ra" rows={5} value={clos} disabled={working} onChange={(e) => setClos(e.target.value)} />
              <h3>Nội dung, đề mục (CONT), mỗi dòng một CONT</h3>
              <textarea aria-label="Nội dung, đề mục" rows={5} value={conts} disabled={working} onChange={(e) => setConts(e.target.value)} />
              <small>Hai phần này sửa ở đây chỉ đổi danh sách CLO, CONT, không đổi nội dung đề cương bên dưới. Bài giảng của từng ngày lấy theo lịch trong ứng dụng.</small>
            </div>
            <details className="card">
              <summary>Xem nội dung đề cương sẽ đưa lên</summary>
              {/* Bộ đọc Word đã mã hoá mọi chữ, chỉ sinh ra vài thẻ định dạng. */}
              <div className="wordview" dangerouslySetInnerHTML={{ __html: draft.html }} />
            </details>
          </>
        )}
        {old.length > 0 && <div className="note">Đề cương cũ trên MyDTU được giữ lại ở: {old.join("; ")}</div>}
      </div>
    </Modal>
  );
}
