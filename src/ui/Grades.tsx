import { useMemo, useRef, useState } from "react";
import * as api from "../api";
import { gradebookSheet } from "../core/export";
import { arrange, canShare, inputsOf, MAX_SHARE, setGrade, setShare, type Input } from "../core/groups";
import { gradeOf, scoreClass, shareOf } from "../core/score";
import type { Column } from "../core/types";
import { fmt, parseNum, plain } from "../core/util";
import type { ViewProps } from "./App";
import { AddColumnDialog } from "./AddColumn";
import { GroupGrades } from "./Groups";
import { cellKeys, groupStart, NumInput, useOrder, useUi } from "./kit";
import { StudentDialog } from "./StudentDialog";

export function GradesView({ c, update, startByGroup }: ViewProps & { startByGroup?: boolean }) {
  const ui = useUi();
  const [query, setQuery] = useState("");
  const [byGroup, setByGroup] = useState(!!startByGroup);
  const [detail, setDetail] = useState("");
  const [adding, setAdding] = useState(false);
  const table = useRef<HTMLTableElement>(null);
  const scores = useMemo(() => scoreClass(c), [c]);
  const q = plain(query);
  const { order, picker, grouped, groupName } = useOrder(c);
  const stt = new Map(scores.map((r, i) => [r.student.id, i + 1]));
  const shown = arrange(c, order, scores.filter(({ student: s }) => !q || plain(`${s.last} ${s.first}`).includes(q) || s.id.includes(query.trim())), (r) => r.student);
  const fields = c.columns.flatMap((col) => inputsOf(col).flatMap((x) => [...(x.byGroup ? [{ id: `${x.id}%`, x, col, share: true }] : []), { id: x.id, x, col, share: false }]));

  /** Dán vùng ô từ Excel, bắt đầu từ ô đang chọn, theo thứ tự đang hiển thị. */
  const paste = (r0: number, f0: number, text: string) => {
    const lines = text.replace(/\r/g, "").replace(/\n+$/, "").split("\n").map((l) => l.split("\t"));
    let done = 0;
    let skipped = 0;
    const edits: { x: Input; sid: string; v: number; share: boolean }[] = [];
    lines.forEach((cells, i) =>
      cells.forEach((raw, j) => {
        const row = shown[r0 + i];
        const f = fields[f0 + j];
        const v = parseNum(f?.share ? raw.replace("%", "") : raw);
        if (v === null) return;
        if (!row || !f || isNaN(v) || v > (f.share ? MAX_SHARE : f.col.max) || (f.share && !canShare(c, f.x.id, row.student)) || row.cells[f.col.id].locked) return void skipped++;
        edits.push({ x: f.x, sid: row.student.id, v, share: f.share });
        done++;
      }),
    );
    if (edits.length) update((d) => edits.forEach((e) => (e.share ? setShare(d, e.x.id, e.sid, e.v) : setGrade(d, e.x, e.sid, e.v))));
    ui.toast(`Đã dán ${done} điểm.${skipped ? ` Bỏ qua ${skipped} ô không hợp lệ hoặc đã khoá.` : ""}`, skipped > 0);
  };

  const unlock = async (col: Column) => {
    const ok = await ui.ask({
      title: `Mở khoá cột ${col.name}?`,
      text: "Điểm cột này đã xuất. Sau khi mở khoá, điểm được tính lại và có thể khác với file đã tải lên hệ thống.",
      ok: "Mở khoá",
    });
    if (ok) update((d) => void delete d.columns.find((x) => x.id === col.id)!.lock);
  };

  const exportAll = async () => {
    try {
      const saved = await api.saveSheets([{ name: `Bang_diem_${c.code || c.name}.xlsx`, sheet: gradebookSheet(c) }]);
      if (saved) {
        ui.toast("Đã lưu bảng điểm.");
        void api.reveal(saved[0]);
      }
    } catch (e) {
      ui.toast(api.message(e), true);
    }
  };

  const addDialog = adding && <AddColumnDialog c={c} update={update} onClose={() => setAdding(false)} />;
  if (!c.columns.length)
    return <div className="view"><div className="empty"><h2>Chưa có cột điểm</h2><p className="dim">Mỗi môn có các cột khác nhau. Thêm cột đầu tiên để bắt đầu nhập điểm.</p><button className="primary" onClick={() => setAdding(true)}>Thêm cột điểm</button></div>{addDialog}</div>;

  const shareHead = (x: Input) => <th key={`${x.id}%`} className="n part" title="Điểm của mỗi người = % này × điểm chung của nhóm"><small>% điểm<br />nhóm</small></th>;
  let f = -1;
  const fieldIndex = new Map(fields.map((x) => [x.id, ++f]));
  return (
    <div className="view split">
      <div className="pane">
        <div className="bar row">
          <span className="seg" role="group" aria-label="Cách xem">
            <button className={byGroup ? "" : "on"} aria-pressed={!byGroup} onClick={() => setByGroup(false)}>Theo sinh viên</button>
            <button className={byGroup ? "on" : ""} aria-pressed={byGroup} onClick={() => setByGroup(true)}>Theo nhóm</button>
          </span>
          <input className="grow" disabled={byGroup} type="search" placeholder="Tìm theo tên hoặc mã sinh viên" aria-label="Tìm sinh viên" value={query} onChange={(e) => setQuery(e.target.value)} />
          {!byGroup && picker}
          <small className="keys">Enter: xuống dòng. Dán được cả cột từ Excel.</small>
          <button onClick={() => setAdding(true)}>Thêm cột điểm</button>
          <button onClick={exportAll}>Lưu bảng điểm tổng…</button>
        </div>
        {byGroup ? <GroupGrades c={c} update={update} /> : <div className="scroll sheet">
          <table
            ref={table}
            onKeyDown={cellKeys(table, shown.length)}
          >
            <thead>
              <tr>
                <th className="n">STT</th><th className="pin">Họ tên</th>{grouped && <th>Nhóm</th>}<th>Mã sinh viên</th>
                {c.columns.map((col) => [
                  ...(col.kind === "average" ? col.parts.flatMap((p) => [p.byGroup && shareHead(p), <th key={p.id} className="n part"><small>{p.name}{p.byGroup && <><br />theo nhóm</>}</small></th>]) : []),
                  col.byGroup && shareHead(col),
                  <th key={col.id} className="n key">
                    {col.name || "(chưa đặt tên)"}<br />
                    <small>{fmt(col.weight)}%{col.byGroup && " · theo nhóm"}{col.lock && <> · <button className="link" onClick={() => unlock(col)}>Đã xuất, mở khoá</button></>}</small>
                  </th>,
                ])}
                {c.bonuses.length > 0 && <th className="n part">Điểm cộng<br /><small>cả kỳ</small></th>}
                <th className="n key">Tổng<br /><small>tạm tính</small></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r, row) => {
                const s = r.student;
                return (
                  <tr key={s.id} className={groupStart(order, s, shown[row - 1]?.student)}>
                    <td className="n dim">{stt.get(s.id)}</td>
                    <td className="pin"><button className="link" onClick={() => setDetail(s.id)}>{s.last} <b>{s.first}</b></button></td>
                    {grouped && <td>{groupName(s) || <span className="dim">Chưa có</span>}</td>}
                    <td className="id">{s.id}</td>
                    {c.columns.map((col) => {
                      const x = r.cells[col.id];
                      const input = (f: Input, label: string) => {
                        const id = f.id;
                        const own = f.byGroup && c.grades[id]?.[s.id] !== undefined && s.group && c.groupGrades?.[id]?.[s.group] !== undefined;
                        return <>{own && <span className="tag warn" title={`Điểm nhóm là ${fmt(c.groupGrades![id][s.group!])}. Xoá ô này để theo điểm nhóm.`}>riêng</span>}<NumInput
                          cell={`${row}:${fieldIndex.get(id)}`}
                          label={`${label}, ${s.last} ${s.first}`}
                          value={gradeOf(c, f, s)}
                          allowEmpty min={0} max={col.max} disabled={x.locked}
                          onChange={(v) => update((d) => setGrade(d, f, s.id, v))}
                          onPasteText={(t) => paste(row, fieldIndex.get(id)!, t)}
                        /></>;
                      };
                      const share = (f: Input, label: string) => {
                        if (!f.byGroup) return null;
                        const own = c.grades[f.id]?.[s.id] !== undefined;
                        const free = canShare(c, f.id, s);
                        const why = !s.group ? "Chưa có nhóm" : own ? (free ? "Đang dùng điểm riêng. Nhập % để theo điểm nhóm." : "Đang dùng điểm riêng, nhóm chưa có điểm.") : undefined;
                        return (
                          <td key={`${f.id}%`} className="n part" title={why}>
                            <NumInput
                              percent cell={`${row}:${fieldIndex.get(`${f.id}%`)}`}
                              label={`% điểm nhóm ${label}, ${s.last} ${s.first}`}
                              value={own || !s.group ? null : shareOf(c, f.id, s)}
                              allowEmpty min={0} max={MAX_SHARE} disabled={x.locked || !free}
                              onChange={(v) => update((d) => setShare(d, f.id, s.id, v))}
                              onPasteText={(t) => paste(row, fieldIndex.get(`${f.id}%`)!, t)}
                            />
                          </td>
                        );
                      };
                      const result = (
                        <span className="final" title={x.recalculated !== null ? `Tính lại ra ${fmt(x.recalculated)}` : undefined}>
                          {fmt(x.final)}{x.recalculated !== null && <span className="tag warn">khác</span>}
                        </span>
                      );
                      if (col.kind === "average")
                        return [
                          ...col.parts.flatMap((p) => [share(p, p.name), <td key={p.id} className="n part">{input(p, p.name)}</td>]),
                          <td key={col.id} className="n key">{x.gain > 0 && <small className="plus">+{fmt(x.gain)} </small>}{result}</td>,
                        ];
                      if (col.kind === "attendance") return <td key={col.id} className="n key">{x.gain > 0 && <small className="plus">+{fmt(x.gain)} </small>}{result}</td>;
                      // Hiện cả điểm sau cùng khi nó khác số đã nhập: có điểm cộng, hoặc do làm tròn.
                      return [
                        share(col, col.name),
                        <td key={col.id} className="n key">
                          {input(col, col.name)}
                          {(x.gain > 0 || x.recalculated !== null || x.final !== x.base) && <> <small className="plus">{x.gain > 0 && `+${fmt(x.gain)} `}=</small> {result}</>}
                        </td>,
                      ];
                    })}
                    {c.bonuses.length > 0 && <td className="n part">{fmt(r.bonusTotal)}{r.bonusLeft > 0 && <><br /><small>dư {fmt(r.bonusLeft)}</small></>}</td>}
                    <td className={"n key" + (r.complete ? "" : " dim")}>{fmt(r.total)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>}
      </div>
      {addDialog}
      {detail && <StudentDialog c={c} update={update} id={detail} onClose={() => setDetail("")} />}
    </div>
  );
}
