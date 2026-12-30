import { useState } from "react";
import { inputsOf } from "../core/groups";
import { scoreStudent, shareOf } from "../core/score";
import type { Student } from "../core/types";
import { fmt, isoToVn, newId } from "../core/util";
import type { ViewProps } from "./App";
import { MARKS } from "./Attendance";
import { Field, Modal, NumInput, TextInput } from "./kit";

/** Toàn bộ thông tin của một sinh viên và cách tính ra từng điểm. */
export function StudentDialog({ c, update, id, onClose }: ViewProps & { id: string; onClose: () => void }) {
  const [points, setPoints] = useState(0);
  const [reason, setReason] = useState("");
  const s = c.students.find((x) => x.id === id);
  if (!s) return null;
  const edit = (f: (x: Student) => void) => update((d) => f(d.students.find((x) => x.id === id)!));
  /** Cách ra điểm từ điểm nhóm, khi người này đang theo điểm nhóm. */
  const fromTeam = (col: (typeof c.columns)[number]) =>
    inputsOf(col).flatMap((x) => {
      const team = x.byGroup && s.group && c.grades[x.id]?.[id] === undefined ? c.groupGrades?.[x.id]?.[s.group] : undefined;
      return team === undefined ? [] : [`${x.id === col.id ? "" : `${x.name}: `}điểm nhóm ${fmt(team)} × ${fmt(shareOf(c, x.id, s))}%`];
    }).join("; ");
  const r = scoreStudent(c, s);
  const a = r.attendance;
  const marked = c.sessions.map((x, i) => ({ x, i, m: c.marks[x.id]?.[id] })).filter((x) => x.m);
  const bonuses = c.bonuses.filter((b) => b.studentId === id);
  const sessionName = (sid: string | null) => {
    const i = c.sessions.findIndex((x) => x.id === sid);
    return i < 0 ? "Ngoài buổi học" : `Buổi ${i + 1}, ${isoToVn(c.sessions[i].date)}`;
  };
  return (
    <Modal wide title={`${s.last} ${s.first}`} onClose={onClose}>
      <div className="stack">
        <p className="dim">Mã sinh viên <span className="id">{s.id}</span> · Sinh ngày {s.dob || "chưa có"}{s.status === "withdrawn" && " · Đã huỷ lớp"}{(g => g && ` · ${g.name}${g.leader === s.id ? " (nhóm trưởng)" : ""}`)(c.groups?.find((x) => x.id === s.group))}{s.joined && ` · Vào lớp ${isoToVn(s.joined)}`}</p>
        <div className="card stack">
          <h3>Điểm</h3>
          <table>
            <thead><tr><th>Cột</th><th className="n">Điểm gốc</th><th className="n">Điểm cộng</th><th className="n">Kết quả</th><th></th></tr></thead>
            <tbody>
              {c.columns.map((col) => {
                const x = r.cells[col.id];
                return (
                  <tr key={col.id}>
                    <td>{col.name}{fromTeam(col) && <><br /><small>{fromTeam(col)}</small></>}</td>
                    <td className="n">{fmt(x.base) || "Chưa có"}</td>
                    <td className="n plus">{x.used > 0 ? `+${fmt(x.gain)} (dùng ${fmt(x.used)})` : ""}</td>
                    <td className="n final">{fmt(x.final)}</td>
                    <td>{x.locked && <span className="tag">Đã xuất</span>} {x.recalculated !== null && <span className="tag warn">Tính lại ra {fmt(x.recalculated)}</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {r.bonusLeft > 0 && (
            <p className="dim">
              Còn {fmt(r.bonusLeft)} điểm cộng chưa dùng: {r.waitingFor ? `đang chờ điểm gốc của cột “${r.waitingFor}”.` : c.rules.bonusTargets.length ? "các cột nhận điểm cộng đã đủ mức tối đa hoặc đã xuất." : "chưa chọn cột nhận điểm cộng trong phần quy định."}
            </p>
          )}
        </div>
        <div className="card stack">
          <h3>Chuyên cần</h3>
          <p>
            {fmt(c.rules.base)} − {fmt(a.deduction)} = <b>{fmt(a.score)}</b>
            <span className="dim"> ({a.countedAbsent} vắng, {a.countedLate} muộn tính thành {fmt(a.lateAsAbsent)} vắng, {a.countedExcused} có phép)</span>{a.waived.length > 0 && <span className="dim">. Đã miễn {a.waived.length} lần nghỉ đầu.</span>}
          </p>
          {marked.length > 0 && (
            <div className="wrap">
              {marked.map(({ x, i, m }) => (
                <span key={x.id} className={"tag " + m}>Buổi {i + 1} ({isoToVn(x.date).slice(0, 5)}): {MARKS.find((k) => k[0] === m)![1].toLowerCase()}{a.waived.includes(x.id) && ", được miễn"}</span>
              ))}
            </div>
          )}
        </div>
        <div className="card stack">
          <h3>Điểm cộng: {fmt(r.bonusTotal)}</h3>
          {bonuses.map((b) => (
            <div className="row" key={b.id}>
              <span className="final plus" style={{ width: 44 }}>+{fmt(b.points)}</span>
              <span className="grow">{b.reason || "Không ghi lý do"} <span className="dim">· {sessionName(b.sessionId)}</span></span>
              <button className="icon" aria-label="Xoá điểm cộng này" onClick={() => update((d) => void (d.bonuses = d.bonuses.filter((x) => x.id !== b.id)))}>✕</button>
            </div>
          ))}
          <div className="row">
            <NumInput label="Số điểm cộng" value={points} min={0} max={100} onChange={(v) => setPoints(v!)} />
            <input className="grow" placeholder="Lý do" aria-label="Lý do" value={reason} onChange={(e) => setReason(e.target.value)} />
            <button disabled={!points} onClick={() => { update((d) => void d.bonuses.push({ id: newId(), studentId: id, sessionId: null, points, reason: reason.trim() })); setReason(""); }}>Thêm điểm cộng</button>
          </div>
        </div>
        <div className="card stack">
          <h3>Sửa thông tin</h3>
          <div className="grid2">
            <Field label="Họ lót"><TextInput label="Họ lót" value={s.last} onChange={(v) => edit((x) => void (x.last = v.trim()))} /></Field>
            <Field label="Tên"><TextInput label="Tên" value={s.first} onChange={(v) => edit((x) => void (x.first = v.trim() || x.first))} /></Field>
            <Field label="Ngày sinh"><TextInput label="Ngày sinh" placeholder="31/12/2006" value={s.dob} onChange={(v) => edit((x) => void (x.dob = v.trim()))} /></Field>
            <Field label="Vào lớp từ ngày" hint="Để trống là từ đầu kỳ. Các buổi trước ngày này không tính chuyên cần.">
              <input type="date" value={s.joined ?? ""} onChange={(e) => edit((x) => void (e.target.value ? (x.joined = e.target.value) : delete x.joined))} />
            </Field>
          </div>
        </div>
      </div>
    </Modal>
  );
}
