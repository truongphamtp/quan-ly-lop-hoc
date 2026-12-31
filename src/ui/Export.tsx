import { useEffect, useState } from "react";
import * as api from "../api";
import { buildSheet, fillTemplate, guessColumn, outputName, parseTemplate, recordExport, type Template } from "../core/export";
import { fmt } from "../core/util";
import type { ViewProps } from "./App";
import { FileDrop, useUi } from "./kit";

interface Item {
  key: number;
  t: Template;
  columnId: string;
  open: boolean;
}
let nextKey = 1;

const ISSUE = { unknown: "Không có trong lớp", withdrawn: "Đã huỷ lớp", missing: "Chưa có điểm", tooHigh: "Vượt mức tối đa" };

export function ExportView({ c, update, incoming, onTaken, onUpload }: ViewProps & { incoming: File[]; onTaken: () => void; onUpload: () => void }) {
  const ui = useUi();
  const [items, setItems] = useState<Item[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [asText, setAsText] = useState(false);
  const [saved, setSaved] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const load = async (files: File[]) => {
    const ok: Item[] = [];
    const bad: string[] = [];
    for (const f of files) {
      try {
        const t = parseTemplate(await api.readSheet(f), f.name);
        ok.push({ key: nextKey++, t, columnId: guessColumn(t, c.columns)?.id ?? "", open: false });
      } catch (e) {
        bad.push(`${f.name}: ${api.message(e)}`);
      }
    }
    setItems((old) => [...old.filter((o) => !ok.some((n) => n.t.fileName === o.t.fileName)), ...ok]);
    setErrors(bad);
    setSaved([]);
  };

  // File đã tải trong cửa sổ MyDTU.
  useEffect(() => {
    if (incoming.length) void load(incoming).then(onTaken);
  }, [incoming.length]);

  const ready = items.map((it) => {
    const col = c.columns.find((x) => x.id === it.columnId);
    return { ...it, col, fill: col && fillTemplate(c, it.t, col) };
  });
  const duplicate = new Set(items.map((i) => i.columnId).filter((x, i, a) => x && a.indexOf(x) !== i));
  const canExport = !busy && ready.length > 0 && !duplicate.size && ready.every((r) => r.fill && !r.fill.blocked);
  const patch = (key: number, p: Partial<Item>) => setItems(items.map((i) => (i.key === key ? { ...i, ...p } : i)));

  const run = async () => {
    setBusy(true);
    try {
      const files = ready.map((r) => ({ name: outputName(r.t), sheet: buildSheet(r.t, r.fill!, asText, c.rules.decimals) }));
      const paths = await api.saveSheets(files);
      if (!paths) return;
      update((d) => ready.forEach((r, i) => recordExport(d, r.columnId, r.fill!, paths[i].split(/[\\/]/).pop()!)));
      setSaved(paths);
      setItems([]);
    } catch (e) {
      ui.toast(api.message(e), true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="view">
      <div className="settings">
        {api.mydtu.available && c.code && (
          <div className="card row">
            <span className="grow">Đưa điểm thẳng lên MyDTU, một hoặc nhiều lớp, không phải tải file mẫu.</span>
            <button className="primary" onClick={onUpload}>Đưa điểm lên MyDTU…</button>
          </div>
        )}
        <FileDrop multiple onFiles={load}>
          Kéo file nhập điểm tải từ hệ thống (dạng CLASS_….xls) vào đây, hoặc bấm để chọn. Chọn được nhiều file cùng lúc.
        </FileDrop>
        {errors.map((e) => <div className="note bad" key={e}>{e}</div>)}
        {saved.length > 0 && (
          <div className="note ok row">
            <span className="grow">Đã lưu {saved.length} file .xlsx, sẵn sàng tải lên hệ thống. Các cột vừa xuất đã được khoá điểm.</span>
            {!api.android && <button onClick={() => api.reveal(saved[0]).catch((e) => ui.toast(api.message(e), true))}>{/Windows/.test(navigator.userAgent) ? "Hiện trong thư mục" : "Hiện trong Finder"}</button>}
          </div>
        )}
        {ready.map((r) => (
          <div className="card stack" key={r.key}>
            <div className="row">
              <b className="grow">{r.t.fileName}</b>
              <span className="dim">Cột điểm</span>
              <select aria-label={`Cột điểm cho ${r.t.fileName}`} value={r.columnId} onChange={(e) => patch(r.key, { columnId: e.target.value })}>
                <option value="">Chọn cột…</option>
                {c.columns.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
              <button className="icon" aria-label={`Bỏ ${r.t.fileName}`} onClick={() => setItems(items.filter((i) => i.key !== r.key))}>✕</button>
            </div>
            {!r.col && <div className="note">Chưa nhận ra cột điểm từ tên file. Hãy chọn cột.</div>}
            {duplicate.has(r.columnId) && <div className="note bad">Hai file đang dùng cùng một cột điểm.</div>}
            {r.fill && (
              <>
                {r.fill.warnings.length > 0 ? (
                  <div className={"note" + (r.fill.blocked ? " bad" : "")}><ul>{r.fill.warnings.map((w) => <li key={w}>{w}</li>)}</ul></div>
                ) : (
                  <div className="note ok">Khớp đủ {r.t.rows.length} sinh viên, không có lỗi.</div>
                )}
                {r.fill.blocked && <p className="dim">Chưa xuất được file này: cần có điểm và không điểm nào vượt mức tối đa.</p>}
                {r.col!.lock && <p className="dim">Cột này đã xuất trước đó, file mới dùng lại điểm đã chốt. Muốn tính lại thì mở khoá trong bảng điểm.</p>}
                <button className="link" onClick={() => patch(r.key, { open: !r.open })}>{r.open ? "Ẩn điểm" : "Xem trước điểm"}</button>
                {r.open && (
                  <div className="tablebox" style={{ maxHeight: 320 }}>
                    <table>
                      <thead><tr><th>Mã sinh viên</th><th>Họ tên</th><th className="n">Điểm</th><th></th></tr></thead>
                      <tbody>
                        {r.fill.rows.map((x) => (
                          <tr key={x.index}><td className="id">{x.id}</td><td>{x.name}</td><td className="n final">{fmt(x.score)}</td><td>{x.issue && <span className="tag warn">{ISSUE[x.issue]}</span>}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>
        ))}
        {items.length > 0 && (
          <div className="row">
            <button className="primary" disabled={!canExport} onClick={run}>Xuất {items.length} file .xlsx…</button>
            <label className="row">
              <input type="checkbox" checked={asText} onChange={(e) => setAsText(e.target.checked)} />
              <span>Ghi điểm dạng chữ (chỉ dùng nếu hệ thống không nhận điểm dạng số)</span>
            </label>
          </div>
        )}
        {c.exports.length > 0 && (
          <div className="card stack">
            <h3>Đã xuất</h3>
            <table>
              <thead><tr><th>Thời gian</th><th>Cột</th><th>File</th><th className="n">Số điểm</th></tr></thead>
              <tbody>
                {c.exports.map((x) => <tr key={x.at + x.columnName}><td>{new Date(x.at).toLocaleString("vi-VN")}</td><td>{x.columnName}</td><td>{x.fileName}</td><td className="n">{x.count}</td></tr>)}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
