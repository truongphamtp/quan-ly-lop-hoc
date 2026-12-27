import { makeColumn } from "../core/classroom";
import type { Column } from "../core/types";
import { fmt, newId } from "../core/util";
import { NumInput } from "./kit";

interface Props {
  columns: Column[];
  onChange: (recipe: (cols: Column[]) => void) => void;
  /** Hỏi trước khi xoá cột hoặc bài đã có điểm. */
  confirmDelete?: (ids: string[], name: string) => Promise<boolean>;
  hasData?: (col: Column) => boolean;
}

export function ColumnsEditor({ columns, onChange, confirmDelete, hasData }: Props) {
  const sum = columns.reduce((t, c) => t + c.weight, 0);
  const edit = (id: string, f: (c: Column) => void) => onChange((cols) => f(cols.find((c) => c.id === id)!));
  return (
    <div className="stack">
      <div>
        <h3>Cột điểm</h3>
        <small>Đặt tên giống tên cột trên hệ thống (ví dụ “Chuyên cần”) để ứng dụng tự nhận đúng file khi xuất điểm.</small>
      </div>
      {columns.map((c, i) => (
        <div key={c.id} className="stack">
          <div className="row">
            <input className="grow" aria-label="Tên cột" value={c.name} placeholder="Tên cột" onChange={(e) => edit(c.id, (x) => void (x.name = e.target.value))} />
            <select
              aria-label={`Cách tính cột ${c.name}`}
              value={c.kind}
              disabled={!!c.lock || hasData?.(c)}
              title={c.lock || hasData?.(c) ? "Cột đã có điểm nên không đổi được cách tính" : undefined}
              onChange={(e) =>
                edit(c.id, (x) => {
                  x.kind = e.target.value as Column["kind"];
                  if (x.kind === "average" && !x.parts.length) x.parts = [1, 2].map((n) => ({ id: newId(), name: `Bài ${n}`, weight: 1 }));
                })
              }
            >
              <option value="manual">Nhập điểm trực tiếp</option>
              <option value="attendance">Tính từ chuyên cần</option>
              <option value="average">Trung bình nhiều bài</option>
            </select>
            <NumInput label={`Trọng số ${c.name}`} value={c.weight} min={0} max={100} onChange={(v) => edit(c.id, (x) => void (x.weight = v!))} />
            <span className="dim">%</span>
            <button className="icon" aria-label={`Chuyển ${c.name} lên`} disabled={i === 0} onClick={() => onChange((cols) => void cols.splice(i - 1, 0, ...cols.splice(i, 1)))}>↑</button>
            <button className="icon" aria-label={`Chuyển ${c.name} xuống`} disabled={i === columns.length - 1} onClick={() => onChange((cols) => void cols.splice(i + 1, 0, ...cols.splice(i, 1)))}>↓</button>
            <button
              className="icon"
              aria-label={`Xoá cột ${c.name}`}
              onClick={async () => {
                if (!confirmDelete || (await confirmDelete([c.id, ...c.parts.map((p) => p.id)], c.name))) onChange((cols) => void cols.splice(cols.findIndex((x) => x.id === c.id), 1));
              }}
            >
              ✕
            </button>
          </div>
          {c.kind === "average" && (
            <div className="card stack" style={{ marginLeft: 20, padding: 12 }}>
              {c.parts.map((p, j) => (
                <div className="row" key={p.id}>
                  <input className="grow" aria-label="Tên bài" value={p.name} onChange={(e) => edit(c.id, (x) => void (x.parts[j].name = e.target.value))} />
                  <span className="dim">Hệ số</span>
                  <NumInput label={`Hệ số ${p.name}`} value={p.weight} min={0} max={100} onChange={(v) => edit(c.id, (x) => void (x.parts[j].weight = v!))} />
                  <button
                    className="icon"
                    aria-label={`Xoá ${p.name}`}
                    onClick={async () => {
                      if (!confirmDelete || (await confirmDelete([p.id], p.name))) edit(c.id, (x) => void (x.parts = x.parts.filter((y) => y.id !== p.id)));
                    }}
                  >
                    ✕
                  </button>
                </div>
              ))}
              <div className="row">
                <button onClick={() => edit(c.id, (x) => void x.parts.push({ id: newId(), name: `Bài ${x.parts.length + 1}`, weight: 1 }))}>Thêm bài</button>
                <label className="row">
                  <input type="checkbox" checked={c.missingAsZero} onChange={(e) => edit(c.id, (x) => void (x.missingAsZero = e.target.checked))} />
                  <span>Bài chưa có điểm tính là 0</span>
                </label>
              </div>
            </div>
          )}
        </div>
      ))}
      <div className="row">
        <button onClick={() => onChange((cols) => void cols.push(makeColumn("", 0)))}>Thêm cột điểm</button>
        <span className="dim">Tổng trọng số {fmt(sum)}%{Math.abs(sum - 100) > 0.01 && " (chưa đủ 100%, vẫn dùng được nếu có cột do trường nhập)"}</span>
      </div>
    </div>
  );
}
