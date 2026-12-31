import { useEffect, useRef, useState } from "react";
import * as api from "../api";
import { buildSheet, outputName, recordExport, type Template } from "../core/export";
import { compact, findLink, mismatches, prepare, type GradeLink, type Prepared } from "../core/mydtu";
import { scoreStudent } from "../core/score";
import { termKey, termLabel } from "../core/term";
import type { ClassRoom, Column } from "../core/types";
import { look, Stopped, Visit, type PortalClass } from "../mydtu";
import { Modal } from "./kit";
import type { EditClass } from "./Syllabus";

interface Job {
  key: string;
  classId: string;
  columnId: string;
  on: boolean;
  /** Có khi đã kiểm tra trên MyDTU. */
  at?: { portal: PortalClass; link: GradeLink; t: Template; ready: Prepared };
  problem?: string;
  state?: "waiting" | "done" | "differs" | "skipped";
  differs?: string;
}

const hasScores = (c: ClassRoom, col: Column) => c.students.some((s) => s.status === "active" && scoreStudent(c, s).cells[col.id].final !== null);

/** Đưa điểm lên MyDTU: ứng dụng điền và gắn file, người dùng tự bấm Upload Điểm và gõ mật khẩu cho từng cột. */
export function UploadDialog({ c, classes, edit, onClose }: { c: ClassRoom; classes: ClassRoom[]; edit: EditClass; onClose: () => void }) {
  const all = classes.filter((x) => !x.archived && x.code && termKey(x.term) === termKey(c.term));
  const [jobs, setJobs] = useState<Job[]>(() => all.flatMap((x) => x.columns.map((col) => ({ key: `${x.id} ${col.id}`, classId: x.id, columnId: col.id, on: x.id === c.id && hasScores(x, col) }))));
  const [checked, setChecked] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [saying, setSaying] = useState("");
  const [error, setError] = useState("");
  const visit = useRef<Visit | null>(null);
  const skip = useRef(false);
  const working = !!saying;
  const patch = (key: string, p: Partial<Job>) => setJobs((l) => l.map((j) => (j.key === key ? { ...j, ...p } : j)));
  const of = (j: Job) => {
    const x = all.find((y) => y.id === j.classId)!;
    return { x, col: x.columns.find((y) => y.id === j.columnId)! };
  };

  useEffect(() => {
    api.mydtu.open().catch((e) => setError(api.message(e)));
    return () => {
      if (visit.current) visit.current.stopped = true;
    };
  }, []);
  useEffect(() => {
    if (working) return;
    const t = setInterval(() => void look().then((p) => p && setSignedIn(p.signedIn)).catch(() => setSignedIn(false)), 1200);
    return () => clearInterval(t);
  }, [working]);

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
      setJobs((l) => l.map((j) => (j.state === "waiting" ? { ...j, state: undefined } : j)));
      void api.mydtu.back().catch(() => {});
    }
  };
  const fatal = async (v: Visit, e: unknown) => {
    if (v.stopped || !(await look())?.signedIn) throw e;
  };

  const check = () => run(async (v) => {
    void api.mydtu.back();
    const portals = await v.classes(c.term);
    const links = new Map<string, GradeLink[]>();
    for (const j of jobs.filter((x) => x.on)) {
      const { x, col } = of(j);
      try {
        const portal = portals.find((p) => p.classId && compact(p.code) === compact(x.code));
        if (!portal) throw new Error("MyDTU không có lớp này trong học kỳ.");
        if (!links.has(x.id)) links.set(x.id, await v.gradeLinks(portal));
        const link = findLink(links.get(x.id)!, col);
        if (!link) throw new Error("Không tìm thấy cột này trên MyDTU.");
        setSaying(`Đang kiểm tra ${x.code}, ${col.name}…`);
        const page = await v.gradePage(portal, link);
        if (!page.open) throw new Error(page.deadline || "MyDTU đang không cho nhập điểm cột này.");
        const t = await v.template();
        const ready = prepare(x, col, t, page);
        if (ready.stop) throw new Error(ready.stop);
        // Chưa điểm danh hết mà đưa chuyên cần lên thì phải do người dùng tự chọn.
        const early = col.kind === "attendance" && !col.lock && x.sessions.some((s) => !s.taken);
        patch(j.key, { at: { portal, link, t, ready }, problem: undefined, state: undefined, on: !early });
      } catch (e) {
        await fatal(v, e);
        patch(j.key, { problem: api.message(e), at: undefined, on: false });
      }
    }
    setChecked(true);
  });

  const queue = jobs.filter((j) => j.on && j.at && j.state !== "done");
  const send = () => run(async (v) => {
    for (const [i, j] of queue.entries()) {
      const { x, col } = of(j);
      const { portal, link, t, ready } = j.at!;
      const count = ready.fill.rows.filter((r) => r.score !== null).length;
      const what = `${x.code}, cột ${col.name}`;
      skip.current = false;
      patch(j.key, { state: "waiting", differs: undefined });
      setSaying(`${i + 1}/${queue.length}: chờ bạn bấm Upload Điểm cho ${what}…`);
      const name = outputName(t);
      const after = await v.submit(portal, link, name, buildSheet(t, ready.fill, false, x.rules.decimals),
        `${i + 1}/${queue.length}. Đã gắn ${count} điểm của ${what}. Hãy kiểm tra rồi tự bấm "Upload Điểm" và nhập mật khẩu.`, () => skip.current);
      if (!after) {
        patch(j.key, { state: "skipped" });
        continue;
      }
      const wrong = mismatches(ready.fill, after);
      if (wrong.length) {
        patch(j.key, { state: "differs", differs: `${wrong.length}/${count} điểm trên MyDTU chưa giống điểm vừa đưa lên. Hãy xem lại trang nhập điểm trước khi làm tiếp.` });
        return; // không đi tiếp khi chưa rõ cột này đã lưu đúng chưa
      }
      edit(x.id, (d) => recordExport(d, col.id, ready.fill, `MyDTU: ${name}`));
      patch(j.key, { state: "done", on: false });
    }
  });

  const picked = jobs.filter((j) => j.on);
  const waiting = jobs.some((j) => j.state === "waiting");
  const every = jobs.filter((j) => hasScores(of(j).x, of(j).col));
  return (
    <Modal
      wide
      title="Đưa điểm lên MyDTU"
      onClose={onClose}
      footer={
        <>
          <span className="grow dim">{saying}</span>
          {waiting && <button onClick={() => (skip.current = true)}>Bỏ qua cột này</button>}
          {working ? <button className="quiet" onClick={() => void (visit.current && (visit.current.stopped = true))}>Dừng</button> : <button className="quiet" onClick={onClose}>Đóng</button>}
          {checked && !working && <button disabled={!signedIn || !picked.length} onClick={check}>Kiểm tra lại</button>}
          {checked
            ? <button className="primary" disabled={working || !signedIn || !queue.length} onClick={send}>Đưa lên {queue.length} cột điểm</button>
            : <button className="primary" disabled={working || !signedIn || !picked.length} onClick={check}>Kiểm tra {picked.length} cột điểm</button>}
        </>
      }
    >
      <div className="stack">
        {!signedIn && !working && (
          <div className="note row">
            <span className="grow">Hãy đăng nhập trong cửa sổ MyDTU vừa mở.</span>
            <button onClick={() => void api.mydtu.open().catch((e) => setError(api.message(e)))}>Mở cửa sổ MyDTU</button>
          </div>
        )}
        <div className="note">Ứng dụng điền điểm và gắn sẵn file cho từng cột. Bạn tự bấm “Upload Điểm” và nhập mật khẩu trên MyDTU, vì đó là lúc điểm được lưu chính thức. Lưu xong, ứng dụng đọc lại để đối chiếu rồi chuyển sang cột kế tiếp.</div>
        {error && <div className="note bad">{error}</div>}
        {!checked && (
          <div className="row">
            <span className="grow dim">Lớp của {termLabel(c.term)}</span>
            <button className="link" disabled={working} onClick={() => setJobs(jobs.map((j) => ({ ...j, on: every.includes(j) })))}>Chọn tất cả lớp</button>
            <button className="link" disabled={working} onClick={() => setJobs(jobs.map((j) => ({ ...j, on: false })))}>Bỏ chọn</button>
          </div>
        )}
        {all.map((x) => {
          const mine = jobs.filter((j) => j.classId === x.id && (!checked || j.at || j.problem));
          return mine.length > 0 && (
            <div className="card stack" key={x.id}>
              <h3>{x.code} {x.name}</h3>
              {mine.map((j) => {
                const { col } = of(j);
                const empty = !hasScores(x, col);
                const n = j.at?.ready.fill.rows.filter((r) => r.score !== null).length;
                return (
                  <label className="row" key={j.key}>
                    <input type="checkbox" checked={j.on} disabled={working || empty || j.state === "done" || (checked && !j.at)} onChange={(e) => patch(j.key, { on: e.target.checked })} />
                    <span className="grow">
                      {col.name} ({col.weight}%){n !== undefined && `: ${n} điểm`}
                      {j.problem && <><br /><small style={{ color: "var(--red)" }}>{j.problem}</small></>}
                      {j.at?.ready.warnings.map((w) => <span key={w}><br /><small>{w}</small></span>)}
                      {j.differs && <><br /><small style={{ color: "var(--red)" }}>{j.differs}</small></>}
                    </span>
                    <small>{j.state === "done" ? "Đã lưu, đã đối chiếu" : j.state === "waiting" ? "Đang chờ bạn bấm" : j.state === "skipped" ? "Đã bỏ qua" : j.state === "differs" ? "Chưa khớp" : empty ? "Chưa có điểm" : ""}</small>
                  </label>
                );
              })}
            </div>
          );
        })}
      </div>
    </Modal>
  );
}
