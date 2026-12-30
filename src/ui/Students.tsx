import { useState } from "react";
import * as api from "../api";
import { applyRoster, diffRoster, parseRoster, setStatus, type Roster } from "../core/roster";
import type { Student } from "../core/types";
import { isoToVn, plain, today } from "../core/util";
import type { ViewProps } from "./App";
import { Field, FileDrop, Modal, useUi, UploadIcon } from "./kit";
import { StudentDialog } from "./StudentDialog";

export function StudentsView({ c, update }: ViewProps) {
  const ui = useUi();
  const [query, setQuery] = useState("");
  const [detail, setDetail] = useState("");
  const [dialog, setDialog] = useState<"add" | "sync" | null>(null);
  const q = plain(query);
  const match = (s: Student) => !q || plain(`${s.last} ${s.first}`).includes(q) || s.id.includes(query.trim());
  const active = c.students.filter((s) => s.status === "active");
  const gone = c.students.filter((s) => s.status === "withdrawn");
  const change = (id: string, status: Student["status"]) => update((d) => setStatus(d.students.find((s) => s.id === id)!, status));
  const withdraw = async (s: Student) => {
    const ok = await ui.ask({ title: "Chuyển sang “Đã huỷ lớp”?", text: `${s.last} ${s.first} sẽ không còn trong điểm danh và bảng điểm. Dữ liệu cũ vẫn được giữ và khôi phục được.`, ok: "Chuyển" });
    if (ok) change(s.id, "withdrawn");
  };
  const table = (list: Student[], isGone: boolean) => (
    <div className="tablebox">
      <table>
        <thead><tr><th className="n">STT</th><th>Họ tên</th><th>Mã sinh viên</th><th>Ngày sinh</th><th>Vào lớp</th><th></th></tr></thead>
        <tbody>
          {list.filter(match).map((s) => (
            <tr key={s.id}>
              <td className="n dim">{list.indexOf(s) + 1}</td>
              <td><button className="link" onClick={() => setDetail(s.id)}>{s.last} <b>{s.first}</b></button></td>
              <td className="id">{s.id}</td><td>{s.dob}</td>
              <td className="dim">{s.joined ? isoToVn(s.joined) : "Từ đầu"}</td>
              <td className="n">{isGone ? <button onClick={() => change(s.id, "active")}>Khôi phục</button> : <button className="quiet" onClick={() => withdraw(s)}>Huỷ lớp</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  return (
    <div className="view stack">
      <div className="row">
        <input className="grow" type="search" placeholder="Tìm theo tên hoặc mã sinh viên" aria-label="Tìm sinh viên" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button onClick={() => setDialog("add")}>Thêm sinh viên</button>
        <button className="upload" onClick={() => setDialog("sync")}><UploadIcon />Cập nhật từ file…</button>
      </div>
      <h3>Đang học: {active.length}</h3>
      {table(active, false)}
      {gone.length > 0 && <><h3>Đã huỷ lớp: {gone.length}</h3>{table(gone, true)}</>}
      {dialog === "add" && <AddStudent c={c} update={update} onClose={() => setDialog(null)} />}
      {dialog === "sync" && <SyncDialog c={c} update={update} onClose={() => setDialog(null)} />}
      {detail && <StudentDialog c={c} update={update} id={detail} onClose={() => setDetail("")} />}
    </div>
  );
}

function AddStudent({ c, update, onClose }: ViewProps & { onClose: () => void }) {
  const [s, setS] = useState({ id: "", last: "", first: "", dob: "" });
  const [joined, setJoined] = useState(today());
  const id = s.id.trim();
  const exists = c.students.some((x) => x.id === id);
  const text = (k: keyof typeof s) => ({ value: s[k], onChange: (e: { target: { value: string } }) => setS({ ...s, [k]: e.target.value }) });
  return (
    <Modal
      title="Thêm sinh viên"
      onClose={onClose}
      footer={
        <>
          <button className="quiet" onClick={onClose}>Huỷ</button>
          <button className="primary" disabled={!/\d/.test(id) || exists || !s.first.trim()} onClick={() => {
            update((d) => void d.students.push({ id, last: s.last.trim(), first: s.first.trim(), dob: s.dob.trim(), status: "active", joined: joined || undefined }));
            onClose();
          }}>Thêm</button>
        </>
      }
    >
      <div className="stack">
        <Field label="Mã sinh viên" hint={exists ? "Mã này đã có trong lớp (có thể đang ở mục “Đã huỷ lớp”)." : undefined}><input autoFocus {...text("id")} /></Field>
        <div className="grid2">
          <Field label="Họ lót"><input {...text("last")} /></Field>
          <Field label="Tên"><input {...text("first")} /></Field>
          <Field label="Ngày sinh"><input placeholder="31/12/2006" {...text("dob")} /></Field>
          <Field label="Vào lớp từ ngày" hint="Các buổi trước ngày này không tính chuyên cần."><input type="date" value={joined} onChange={(e) => setJoined(e.target.value)} /></Field>
        </div>
      </div>
    </Modal>
  );
}

function SyncDialog({ c, update, onClose }: ViewProps & { onClose: () => void }) {
  const ui = useUi();
  const [roster, setRoster] = useState<Roster | null>(null);
  const [error, setError] = useState("");
  const [removeMissing, setRemoveMissing] = useState(true);
  const [removeSessions, setRemoveSessions] = useState(true);
  const [joined, setJoined] = useState(today());
  const load = async (f: File) => {
    try {
      setRoster(parseRoster(await api.readSheet(f), f.name));
      setError("");
    } catch (e) {
      setRoster(null);
      setError(api.message(e));
    }
  };
  const d = roster && diffRoster(c, roster);
  const names = (l: { id: string; last: string; first: string }[]) => <ul className="plainlist">{l.map((s) => <li key={s.id}>{s.last} {s.first} <span className="dim id">{s.id}</span></li>)}</ul>;
  const dates = (l: { date: string; time: string }[]) => l.map((s) => isoToVn(s.date)).join(", ");
  const sessionsChanged = !!d && d.newSessions.length + d.goneSessions.length + d.retimed.length > 0;
  const nothing = d && !d.added.length && !d.removed.length && !d.restored.length && !d.changed.length && !sessionsChanged;
  const wrong = !!d && (d.overlap < 0.5 || (!!roster!.code && !!c.code && plain(roster!.code) !== plain(c.code)));
  return (
    <Modal
      wide
      title="Cập nhật sinh viên và lịch học từ file"
      onClose={onClose}
      footer={
        d && (
          <>
            <button className="quiet" onClick={onClose}>{nothing ? "Đóng" : "Huỷ"}</button>
            {!nothing && <button className="primary" onClick={() => {
              update((x) => applyRoster(x, roster!, { removeMissing, removeSessions, joined }));
              ui.toast(`Đã cập nhật danh sách${d.newSessions.length ? ` và thêm ${d.newSessions.length} buổi vào lịch điểm danh` : ""}.`);
              onClose();
            }}>Cập nhật</button>}
          </>
        )
      }
    >
      <div className="stack">
        <FileDrop onFiles={([f]) => load(f)}>{roster ? `File có ${roster.students.length} sinh viên. Bấm để chọn file khác.` : "Kéo file danh sách mới tải từ hệ thống vào đây, hoặc bấm để chọn"}</FileDrop>
        {error && <div className="note bad">{error}</div>}
        {roster?.problems.map((p) => <div className="note" key={p}>{p}</div>)}
        {wrong && <div className="note bad">File này có vẻ của lớp khác{roster!.code && ` (${roster!.code})`}: {Math.round(d!.overlap * 100)}% sinh viên đang học có trong file. Hãy kiểm tra lại trước khi cập nhật.</div>}
        {nothing && <div className="note ok">Sinh viên và lịch học không có gì thay đổi.</div>}
        {d && d.removed.length > 0 && (
          <div className="card stack">
            <h3>{d.removed.length} người không còn trong file</h3>
            {names(d.removed)}
            <label className="row"><input type="checkbox" checked={removeMissing} onChange={(e) => setRemoveMissing(e.target.checked)} /><span>Chuyển sang “Đã huỷ lớp” (dữ liệu vẫn được giữ)</span></label>
          </div>
        )}
        {d && d.added.length > 0 && (
          <div className="card stack">
            <h3>{d.added.length} người mới</h3>
            {names(d.added)}
            <Field label="Vào lớp từ ngày" hint="Các buổi trước ngày này không tính chuyên cần."><input type="date" value={joined} onChange={(e) => setJoined(e.target.value)} style={{ width: 170 }} /></Field>
          </div>
        )}
        {d && d.restored.length > 0 && <div className="card stack"><h3>{d.restored.length} người quay lại lớp, khôi phục dữ liệu cũ</h3>{names(d.restored)}</div>}
        {d && d.changed.length > 0 && (
          <div className="card stack">
            <h3>{d.changed.length} người đổi thông tin</h3>
            <ul className="plainlist">{d.changed.map(({ before: b, after: a }) => <li key={a.id}>{b.last} {b.first}, {b.dob} → {a.last} {a.first}, {a.dob}</li>)}</ul>
          </div>
        )}
        {d && (sessionsChanged || d.keptSessions.length > 0) && (
          <div className="card stack">
            <h3>Lịch điểm danh</h3>
            {d.newSessions.length > 0 && <p>Thêm {d.newSessions.length} buổi mới: {dates(d.newSessions)}</p>}
            {d.retimed.length > 0 && <p>Đổi giờ, giữ nguyên dữ liệu đã nhập: {d.retimed.map((x) => `${isoToVn(x.session.date)} (${x.session.time || "chưa có giờ"} → ${x.time})`).join(", ")}</p>}
            {d.keptSessions.length > 0 && <p className="dim">Không có trong file nhưng đã có dữ liệu, được giữ lại: {dates(d.keptSessions)}</p>}
            {d.goneSessions.length > 0 && <label className="row"><input type="checkbox" checked={removeSessions} onChange={(e) => setRemoveSessions(e.target.checked)} /><span>Xoá {d.goneSessions.length} buổi không còn trong file và chưa có dữ liệu: {dates(d.goneSessions)}</span></label>}
          </div>
        )}
      </div>
    </Modal>
  );
}
