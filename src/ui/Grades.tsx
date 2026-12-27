import { useMemo, useRef, useState } from "react";
import * as api from "../api";
import { gradebookSheet } from "../core/export";
import { scoreClass } from "../core/score";
import type { Column } from "../core/types";
import { fmt, parseNum, plain } from "../core/util";
import type { ViewProps } from "./App";
import { AddColumnDialog } from "./AddColumn";
import { NumInput, useUi } from "./kit";
import { StudentDialog } from "./StudentDialog";

/** Mỗi cột nhập được: cột điểm trực tiếp, hoặc từng bài của cột trung bình. */
const inputsOf = (col: Column) => (col.kind === "manual" ? [{ id: col.id, name: col.name, weight: 1 }] : col.kind === "average" ? col.parts : []);

export function GradesView({ c, update }: ViewProps) {
  const ui = useUi();
  const [query, setQuery] = useState("");
  const [detail, setDetail] = useState("");
  const [adding, setAdding] = useState(false);
  const table = useRef<HTMLTableElement>(null);
  const scores = useMemo(() => scoreClass(c), [c]);
  const q = plain(query);
  const shown = scores.filter(({ student: s }) => !q || plain(`${s.last} ${s.first}`).includes(q) || s.id.includes(query.trim()));
  const fields = c.columns.flatMap((col) => inputsOf(col).map((p) => ({ id: p.id, col })));

  const setGrade = (id: string, sid: string, v: number | null) =>
    update((d) => {
      const g = (d.grades[id] ??= {});
      if (v === null) delete g[sid];
      else g[sid] = v;
    });

  const focusCell = (r: number, f: number) => table.current?.querySelector<HTMLInputElement>(`[data-cell="${r}:${f}"]`)?.focus();

  /** Dán vùng ô từ Excel, bắt đầu từ ô đang chọn, theo thứ tự đang hiển thị. */
  const paste = (r0: number, f0: number, text: string) => {
    const lines = text.replace(/\r/g, "").replace(/\n+$/, "").split("\n").map((l) => l.split("\t"));
    let done = 0;
    let skipped = 0;
    const edits: { id: string; sid: string; v: number }[] = [];
    lines.forEach((cells, i) =>
      cells.forEach((raw, j) => {
        const row = shown[r0 + i];
        const f = fields[f0 + j];
        const v = parseNum(raw);
        if (v === null) return;
        if (!row || !f || isNaN(v) || v > f.col.max || row.cells[f.col.id].locked) return void skipped++;
        edits.push({ id: f.id, sid: row.student.id, v });
        done++;
      }),
    );
    if (edits.length) update((d) => edits.forEach((e) => void ((d.grades[e.id] ??= {})[e.sid] = e.v)));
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

  let f = -1;
  const fieldIndex = new Map(fields.map((x) => [x.id, ++f]));
  return (
    <div className="view split">
      <div className="pane">
        <div className="bar row">
          <input className="grow" type="search" placeholder="Tìm theo tên hoặc mã sinh viên" aria-label="Tìm sinh viên" value={query} onChange={(e) => setQuery(e.target.value)} />
          <small>Enter: xuống dòng. Dán được cả cột từ Excel.</small>
          <button onClick={() => setAdding(true)}>Thêm cột điểm</button>
          <button onClick={exportAll}>Lưu bảng điểm tổng…</button>
        </div>
        <div className="scroll sheet">
          <table
            ref={table}
            onKeyDown={(e) => {
              const cell = (e.target as HTMLElement).dataset.cell;
              if (!cell || !["Enter", "ArrowDown", "ArrowUp"].includes(e.key)) return;
              e.preventDefault();
              const [r, k] = cell.split(":").map(Number);
              const next = r + (e.key === "ArrowUp" || (e.key === "Enter" && e.shiftKey) ? -1 : 1);
              if (next < 0 || next >= shown.length) (e.target as HTMLElement).blur();
              else focusCell(next, k);
            }}
          >
            <thead>
              <tr>
                <th className="pin">Họ tên</th><th>Mã sinh viên</th>
                {c.columns.map((col) => [
                  ...(col.kind === "average" ? col.parts.map((p) => <th key={p.id} className="n"><small>{p.name}</small></th>) : []),
                  <th key={col.id} className="n">
                    {col.name || "(chưa đặt tên)"}<br />
                    <small>{fmt(col.weight)}%{col.lock && <> · <button className="link" onClick={() => unlock(col)}>Đã xuất, mở khoá</button></>}</small>
                  </th>,
                ])}
                <th className="n">Điểm cộng<br /><small>cả kỳ</small></th>
                <th className="n">Tổng<br /><small>tạm tính</small></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r, row) => {
                const s = r.student;
                return (
                  <tr key={s.id}>
                    <td className="pin"><button className="link" onClick={() => setDetail(s.id)}>{s.last} <b>{s.first}</b></button></td>
                    <td className="id">{s.id}</td>
                    {c.columns.map((col) => {
                      const x = r.cells[col.id];
                      const input = (id: string, label: string) => (
                        <NumInput
                          cell={`${row}:${fieldIndex.get(id)}`}
                          label={`${label}, ${s.last} ${s.first}`}
                          value={c.grades[id]?.[s.id] ?? null}
                          allowEmpty min={0} max={col.max} disabled={x.locked}
                          onChange={(v) => setGrade(id, s.id, v)}
                          onPasteText={(t) => paste(row, fieldIndex.get(id)!, t)}
                        />
                      );
                      const result = (
                        <span className="final" title={x.recalculated !== null ? `Tính lại ra ${fmt(x.recalculated)}` : undefined}>
                          {fmt(x.final)}{x.recalculated !== null && <span className="tag warn">khác</span>}
                        </span>
                      );
                      if (col.kind === "average")
                        return [
                          ...col.parts.map((p) => <td key={p.id} className="n">{input(p.id, p.name)}</td>),
                          <td key={col.id} className="n">{x.gain > 0 && <small className="plus">+{fmt(x.gain)} </small>}{result}</td>,
                        ];
                      if (col.kind === "attendance") return <td key={col.id} className="n">{x.gain > 0 && <small className="plus">+{fmt(x.gain)} </small>}{result}</td>;
                      return (
                        <td key={col.id} className="n">
                          {input(col.id, col.name)}
                          {(x.gain > 0 || x.recalculated !== null || (x.locked && x.final !== x.base)) && <> <small className="plus">+{fmt(x.gain)} =</small> {result}</>}
                        </td>
                      );
                    })}
                    <td className="n">{fmt(r.bonusTotal)}{r.bonusLeft > 0 && <><br /><small>dư {fmt(r.bonusLeft)}</small></>}</td>
                    <td className={"n" + (r.complete ? " final" : " dim")}>{fmt(r.total)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      {addDialog}
      {detail && <StudentDialog c={c} update={update} id={detail} onClose={() => setDetail("")} />}
    </div>
  );
}
