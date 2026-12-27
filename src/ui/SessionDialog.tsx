import { useState } from "react";
import { makeSession, sortSessions } from "../core/roster";
import type { Session } from "../core/types";
import { today } from "../core/util";
import type { ViewProps } from "./App";
import { Field, Modal, useUi } from "./kit";

export function SessionDialog({ c, update, session, onPick, onClose }: ViewProps & { session: Session | null; onPick: (id: string) => void; onClose: () => void }) {
  const ui = useUi();
  const [date, setDate] = useState(session?.date ?? today());
  const [time, setTime] = useState(session?.time ?? c.sessions[0]?.time ?? "");
  const [exempt, setExempt] = useState(session?.exempt ?? false);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date);

  const save = () => {
    const next = session ?? makeSession(date, time.trim(), exempt);
    update((d) => {
      const found = d.sessions.find((s) => s.id === next.id);
      if (found) Object.assign(found, { date, time: time.trim(), exempt });
      else d.sessions.push({ ...next });
      sortSessions(d);
    });
    onPick(next.id);
    onClose();
  };
  const remove = async () => {
    const n = Object.keys(c.marks[session!.id] ?? {}).length;
    const b = c.bonuses.filter((x) => x.sessionId === session!.id).length;
    const ok = await ui.ask({
      title: "Xoá buổi học?",
      text: n || b ? `Buổi này có ${n} lượt vắng, muộn và ${b} lượt cộng điểm. Tất cả sẽ bị xoá theo.` : "Buổi này chưa có dữ liệu.",
      ok: "Xoá buổi",
      danger: true,
    });
    if (!ok) return;
    update((d) => {
      d.sessions = d.sessions.filter((s) => s.id !== session!.id);
      d.bonuses = d.bonuses.filter((x) => x.sessionId !== session!.id);
      delete d.marks[session!.id];
    });
    onClose();
  };
  return (
    <Modal
      title={session ? "Sửa buổi học" : "Thêm buổi học"}
      onClose={onClose}
      footer={
        <>
          <span className="grow">{session && <button onClick={remove}>Xoá buổi…</button>}</span>
          <button onClick={onClose}>Huỷ</button>
          <button className="primary" disabled={!valid} onClick={save}>{session ? "Lưu" : "Thêm buổi"}</button>
        </>
      }
    >
      <div className="stack">
        <div className="grid2">
          <Field label="Ngày"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Giờ"><input value={time} placeholder="13:00-15:00" onChange={(e) => setTime(e.target.value)} /></Field>
        </div>
        <label className="row"><input type="checkbox" checked={exempt} onChange={(e) => setExempt(e.target.checked)} /><span>Buổi miễn trừ: vắng, muộn không bị trừ điểm</span></label>
      </div>
    </Modal>
  );
}
