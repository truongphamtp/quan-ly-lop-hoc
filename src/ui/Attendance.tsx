import { classKind } from "../core/logbook";
import { useEffect, useMemo, useRef, useState } from "react";
import { attendance } from "../core/score";
import type { ClassRoom, Mark } from "../core/types";
import { fmt, isoToVn, newId, plain, today } from "../core/util";
import type { ViewProps } from "./App";
import { KindSelect } from "./Statement";
import * as api from "../api";
import { attendanceSheet } from "../core/export";
import { arrange, groupsOf } from "../core/groups";
import { campusChoices } from "../core/logbook";
import { groupStart, NumInput, TextInput, useOrder, useUi } from "./kit";
import { StudentDialog } from "./StudentDialog";
import { SessionDialog } from "./SessionDialog";

export const MARKS: [Mark | null, string, string][] = [
  [null, "Có mặt", ""],
  ["late", "Muộn", "M"],
  ["absent", "Vắng", "V"],
  ["excused", "Có phép", "P"],
];

/** Buổi hôm nay; nếu không có thì buổi gần nhất đã qua mà chưa điểm danh, rồi đến buổi sắp tới. */
function initialSession(c: ClassRoom) {
  const now = today();
  return (
    c.sessions.find((s) => s.date === now) ??
    [...c.sessions].reverse().find((s) => s.date < now && !s.taken) ??
    c.sessions.find((s) => s.date > now) ??
    c.sessions[c.sessions.length - 1]
  )?.id;
}

export function AttendanceView({ c, update }: ViewProps) {
  const ui = useUi();
  const [picked, setPicked] = useState(() => initialSession(c) ?? "");
  const [mode, setMode] = useState<"session" | "matrix">("session");
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("");
  const [only, setOnly] = useState(false);
  // Nhiều người không dùng điểm cộng nên mặc định là 0 và ẩn cột; đã đặt thì nhớ cho lớp này.
  const [points, changePoints] = useState(() => {
    const saved = localStorage.getItem(`diem-cong:${c.id}`);
    return saved !== null ? Number(saved) || 0 : c.bonuses.filter((b) => b.sessionId).pop()?.points ?? 0;
  });
  const setPoints = (v: number) => {
    changePoints(v);
    localStorage.setItem(`diem-cong:${c.id}`, String(v));
  };
  const [reason, setReason] = useState("Phát biểu");
  const [detail, setDetail] = useState("");
  const [editSession, setEditSession] = useState<"new" | "edit" | null>(null);

  const index = Math.max(0, c.sessions.findIndex((s) => s.id === picked));
  const session = c.sessions[index];
  const active = useMemo(() => c.students.filter((s) => s.status === "active"), [c.students]);
  const summary = useMemo(() => new Map(active.map((s) => [s.id, attendance(c, s)])), [c, active]);
  const marks = (session && c.marks[session.id]) || {};
  const q = plain(query);
  const team = groupsOf(c).find((g) => g.id === group);
  /** Người có mặt trong nhóm đang chọn. */
  const present = session && team ? active.filter((s) => s.group === team.id && marks[s.id] !== "absent" && marks[s.id] !== "excused" && !(s.joined && session.date < s.joined)) : [];
  const bonusAll = () => {
    update((d) => present.forEach((s) => void d.bonuses.push({ id: newId(), studentId: s.id, sessionId: session.id, points, reason: reason.trim() })));
    ui.toast(`Đã cộng ${fmt(points)} điểm cho ${present.length} người của ${team!.name}.`);
  };
  const { order, picker, grouped, groupName } = useOrder(c);
  const shown = arrange(c, order, active.filter(
    (s) => (!team || s.group === team.id) && (!q || plain(`${s.last} ${s.first}`).includes(q) || s.id.includes(query.trim())) && (mode === "matrix" || !only || marks[s.id]),
  ), (s) => s);
  const sessionBonus = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of c.bonuses) if (b.sessionId === session?.id) m.set(b.studentId, (m.get(b.studentId) ?? 0) + b.points);
    return m;
  }, [c.bonuses, session?.id]);
  const showPlus = points > 0 || sessionBonus.size > 0;
  const count = (m: Mark) => active.filter((s) => marks[s.id] === m).length;

  const setMark = (sid: string, m: Mark | null) =>
    update((d) => {
      const all = (d.marks[session.id] ??= {});
      if (m) all[sid] = m;
      else delete all[sid];
      d.sessions.find((s) => s.id === session.id)!.taken = true;
    });

  /** Màn hình nhỏ giấu bớt các ô ít dùng để danh sách sinh viên lên trên. */
  const [more, setMore] = useState(false);
  // Trên điện thoại các buổi nằm thành một dải ngang, cuộn tới buổi đang chọn.
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => { void strip.current?.querySelector(".on")?.scrollIntoView({ block: "nearest", inline: "center" }); }, [session?.id, mode]);

  const exportExcel = async () => {
    try {
      const saved = await api.saveSheets([{ name: `Diem_danh_${c.code || c.name}.xlsx`, sheet: attendanceSheet(c) }]);
      if (!saved) return;
      ui.toast("Đã lưu bảng điểm danh.");
      await api.reveal(saved[0]);
    } catch (e) {
      ui.toast(api.message(e), true);
    }
  };

  const dialogs = (
    <>
      {detail && <StudentDialog c={c} update={update} id={detail} onClose={() => setDetail("")} />}
      {editSession && (
        <SessionDialog c={c} update={update} session={editSession === "edit" ? session : null} onPick={setPicked} onClose={() => setEditSession(null)} />
      )}
    </>
  );

  if (!session)
    return (
      <div className="view">
        <div className="empty">
          <h2>Chưa có buổi học</h2>
          <p className="dim">Thêm từng buổi, hoặc cập nhật danh sách từ file có sẵn lịch học.</p>
          <button className="primary" onClick={() => setEditSession("new")}>Thêm buổi học</button>
        </div>
        {dialogs}
      </div>
    );

  return (
    <div className="view split">
      <div className="sessions" ref={strip}>
        <div className="kind"><small>Loại hình</small><KindSelect value={classKind(c)} onChange={(v) => update((d) => void (d.kind = v || undefined))} /></div>
        <button className={mode === "matrix" ? "on" : ""} onClick={() => setMode("matrix")}>Bảng tổng hợp</button>
        {c.sessions.map((s, i) => (
          <button key={s.id} className={mode === "session" && i === index ? "on" : ""} onClick={() => { setPicked(s.id); setMode("session"); }}>
            Buổi {i + 1} · {isoToVn(s.date).slice(0, 5)}
            <small>{s.taken ? "Đã điểm danh" : "Chưa điểm danh"}</small>
          </button>
        ))}
        <button className="link" onClick={() => setEditSession("new")}>Thêm buổi học…</button>
      </div>
      <div className={"pane" + (more ? " more" : "")}>
        <div className="bar row">
          <input className="grow" type="search" placeholder="Tìm theo tên (không cần dấu) hoặc mã sinh viên" aria-label="Tìm sinh viên" value={query} onChange={(e) => setQuery(e.target.value)} />
          {groupsOf(c).length > 0 && (
            <select className="extra" aria-label="Lọc theo nhóm" style={{ width: 130 }} value={team?.id ?? ""} onChange={(e) => setGroup(e.target.value)}>
              <option value="">Mọi nhóm</option>
              {groupsOf(c).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          )}
          {picker}
          <button className={mode === "session" ? "extra" : ""} disabled={!c.sessions.some((s) => s.taken)} title="Bảng vắng, muộn, có phép của cả lớp để gửi sinh viên" onClick={exportExcel}>Xuất Excel…</button>
          {mode === "session" && (
            <>
              <label className="row extra"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /><span>Chỉ người vắng, muộn</span></label>
              <button className="extra" onClick={() => setEditSession("edit")}>Sửa buổi</button>
              <button className="small choice" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Thu gọn ▴" : "Tuỳ chọn ▾"}</button>
              <button className={session.taken ? "" : "primary"} disabled={session.taken} onClick={() => update((d) => void (d.sessions.find((s) => s.id === session.id)!.taken = true))}>
                {session.taken ? "Đã điểm danh" : "Xác nhận đã điểm danh"}
              </button>
            </>
          )}
        </div>
        {mode === "session" ? (
          <>
            <div className="bar row">
              <span className="grow">
                <b>{isoToVn(session.date)}</b> {session.time} · {active.length - count("absent") - count("excused")}/{active.length} có mặt · {count("late")} muộn · {count("absent")} vắng · {count("excused")} có phép
              </span>
              <span className="dim extra">{points > 0 ? "Mỗi lần bấm + cộng" : "Điểm cộng mỗi lần (0 là không dùng)"}</span>
              <span className="extra"><NumInput label="Số điểm cộng mỗi lần bấm" value={points} min={0} max={100} onChange={(v) => setPoints(v!)} /></span>
              {points > 0 && <input className="extra" aria-label="Lý do cộng điểm" placeholder="Lý do" style={{ width: 130 }} value={reason} onChange={(e) => setReason(e.target.value)} />}
              {points > 0 && team && <button disabled={!present.length} title="Người vắng và có phép không được cộng" onClick={bonusAll}>Cộng cả nhóm</button>}
            </div>
            <div className="bar row extra" key={session.id}>
              <span className="dim">Địa điểm</span>
              <select aria-label="Địa điểm" value={session.campus ?? ""} onChange={(e) => update((d) => void (d.sessions.find((s) => s.id === session.id)!.campus = e.target.value))}>
                <option value="">Chọn…</option>
                {campusChoices(session.campus).map((x) => <option key={x}>{x}</option>)}
              </select>
              <TextInput label="Phòng học" placeholder="Phòng" style={{ width: 80 }} value={session.room ?? ""} onChange={(v) => update((d) => void (d.sessions.find((s) => s.id === session.id)!.room = v))} />
              <TextInput label="Nội dung bài giảng" placeholder="Nội dung bài giảng (cho sổ đầu bài)" className="grow" value={session.content ?? ""} onChange={(v) => update((d) => void (d.sessions.find((s) => s.id === session.id)!.content = v))} />
            </div>
            <div className="scroll">
              <table className="roll">
                <thead><tr><th className="n">STT</th><th>Họ tên</th>{grouped && <th>Nhóm</th>}<th>Mã sinh viên</th><th>Buổi này</th>{showPlus && <th>Điểm cộng</th>}<th>Cả kỳ</th></tr></thead>
                <tbody>
                  {shown.map((s, row) => {
                    const a = summary.get(s.id)!;
                    const plus = sessionBonus.get(s.id) ?? 0;
                    const early = s.joined && session.date < s.joined;
                    const name = `${s.last} ${s.first}`;
                    return (
                      <tr key={s.id} className={groupStart(order, s, shown[row - 1])}>
                        <td className="n dim">{active.indexOf(s) + 1}</td>
                        <td className="who"><button className="link" onClick={() => setDetail(s.id)}>{s.last} <b>{s.first}</b></button></td>
                        {grouped && <td className="team">{groupName(s) || <span className="dim">Chưa có nhóm</span>}</td>}
                        <td className="id">{s.id}</td>
                        <td className="mark">
                          {early ? <span className="dim">Chưa vào lớp</span> : (
                            <span className="seg" role="group" aria-label={`Điểm danh ${name}`}>
                              {MARKS.map(([m, label]) => {
                                const on = (marks[s.id] ?? null) === m;
                                return <button key={label} aria-pressed={on} className={(on ? "on " : "") + (m ?? "")} onClick={() => setMark(s.id, m)}>{label}</button>;
                              })}
                            </span>
                          )}
                        </td>
                        {showPlus && <td className="plusses">
                          <button className="icon" aria-label={`Bớt điểm cộng ${name}`} disabled={!plus} onClick={() => update((d) => {
                            const last = d.bonuses.map((b) => b.studentId === s.id && b.sessionId === session.id).lastIndexOf(true);
                            if (last >= 0) d.bonuses.splice(last, 1);
                          })}>−</button>
                          <span className={plus ? "final plus" : "dim"}>{plus ? `+${fmt(plus)}` : "0"}</span>
                          <button className="icon" aria-label={`Cộng điểm ${name}`} disabled={!points} onClick={() => update((d) => void d.bonuses.push({ id: newId(), studentId: s.id, sessionId: session.id, points, reason: reason.trim() }))}>+</button>
                        </td>}
                        <td>
                          {a.absent + a.late + a.excused === 0 ? <span className="dim">Đủ</span> : (
                            <span className={c.rules.warnAt > 0 && a.actual >= c.rules.warnAt ? "tag absent" : "dim"}>
                              {[a.absent && `${a.absent} vắng`, a.late && `${a.late} muộn`, a.excused && `${a.excused} phép`].filter(Boolean).join(", ")}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!shown.length && <p className="dim" style={{ padding: 20 }}>Không có sinh viên phù hợp.</p>}
            </div>
          </>
        ) : (
          <div className="scroll sheet">
            <table>
              <thead>
                <tr>
                  <th className="n">STT</th><th className="pin">Họ tên</th>{grouped && <th>Nhóm</th>}
                  {c.sessions.map((s, i) => (
                    <th key={s.id} className="c"><button className="link" title={isoToVn(s.date)} onClick={() => { setPicked(s.id); setMode("session"); }}>B{i + 1}</button><br /><small>{isoToVn(s.date).slice(0, 5)}</small></th>
                  ))}
                  <th className="n">Tính vắng</th><th className="n">Điểm</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((s, row) => {
                  const a = summary.get(s.id)!;
                  return (
                    <tr key={s.id} className={groupStart(order, s, shown[row - 1])}>
                      <td className="n dim">{active.indexOf(s) + 1}</td>
                      <td className="pin"><button className="link" onClick={() => setDetail(s.id)}>{s.last} <b>{s.first}</b></button></td>
                      {grouped && <td>{groupName(s) || <span className="dim">Chưa có</span>}</td>}
                      {c.sessions.map((ses) => {
                        const m = c.marks[ses.id]?.[s.id];
                        return <td key={ses.id} className="c">{m ? <span className={"tag " + (a.waived.includes(ses.id) ? "waived" : m)} title={a.waived.includes(ses.id) ? "Được miễn trừ điểm" : undefined}>{MARKS.find((x) => x[0] === m)![2]}</span> : <span className="dim">{ses.taken ? "·" : ""}</span>}</td>;
                      })}
                      <td className="n">{fmt(a.equivalent)}</td>
                      <td className="n final">{fmt(a.score)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="dim" style={{ padding: "10px 16px" }}>V: vắng, P: có phép, M: muộn. Dấu chấm: có mặt. Ký hiệu gạch ngang: lần nghỉ được miễn. “Tính vắng” gồm muộn đã quy đổi và không gồm lần được miễn.</p>
          </div>
        )}
      </div>
      {dialogs}
    </div>
  );
}
