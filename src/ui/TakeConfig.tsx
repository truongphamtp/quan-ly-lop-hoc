import { useMemo, useState } from "react";
import { groupByTerm, takeConfig, type TakeOptions } from "../core/classroom";
import type { ClassRoom, Column } from "../core/types";
import { fmt } from "../core/util";
import type { ViewProps } from "./App";
import { Field, Modal, useUi } from "./kit";

const PARTS: [keyof TakeOptions, string, string][] = [
  ["columns", "Cột điểm", "Tên cột, trọng số, cách tính, các bài và hệ số"],
  ["attendance", "Chuyên cần", "Mức trừ khi vắng, có phép, muộn, số lần được miễn, mức cảnh báo"],
  ["bonus", "Điểm cộng và làm tròn", "Các cột nhận điểm cộng, tỷ lệ, số chữ số thập phân"],
];
const list = (cols: Column[]) => cols.map((x) => `${x.name} ${fmt(x.weight)}%${x.kind === "average" ? ` (${x.parts.length} bài)` : ""}`).join(", ") || "chưa có cột nào";

export function TakeConfigDialog({ c, update, classes, onClose }: ViewProps & { classes: ClassRoom[]; onClose: () => void }) {
  const ui = useUi();
  const others = classes.filter((x) => x.id !== c.id);
  const [id, setId] = useState("");
  const [use, setUse] = useState<TakeOptions>({ columns: true, attendance: true, bonus: true });
  const from = others.find((x) => x.id === id);
  const after = useMemo(() => {
    if (!from) return null;
    const draft = JSON.parse(JSON.stringify(c)) as ClassRoom;
    return { draft, ...takeConfig(draft, from, use) };
  }, [c, from, use]);

  return (
    <Modal
      title="Lấy thiết lập từ lớp khác"
      onClose={onClose}
      footer={
        <>
          <button className="quiet" onClick={onClose}>Huỷ</button>
          <button
            className="primary"
            disabled={!from || !Object.values(use).some(Boolean)}
            onClick={() => {
              update((d) => void takeConfig(d, from!, use));
              ui.toast(`Đã lấy thiết lập của lớp ${from!.name}. Bấm “Hoàn tác” nếu muốn quay lại.`);
              onClose();
            }}
          >
            Lấy thiết lập
          </button>
        </>
      }
    >
      <div className="stack">
        <Field label="Lấy từ lớp">
          <select value={id} onChange={(e) => setId(e.target.value)}>
            <option value="">Chọn lớp…</option>
            {groupByTerm(others).map((g) => (
              <optgroup key={g.key} label={g.term || "Chưa đặt học kỳ"}>
                {g.classes.map((x) => <option key={x.id} value={x.id}>{x.name}{x.code && x.code !== x.name ? ` (${x.code})` : ""}</option>)}
              </optgroup>
            ))}
          </select>
        </Field>
        {PARTS.map(([k, name, hint]) => (
          <label className="row" key={k}>
            <input type="checkbox" checked={use[k]} onChange={(e) => setUse({ ...use, [k]: e.target.checked })} />
            <span className="grow"><b>{name}</b><br /><small>{hint}</small></span>
          </label>
        ))}
        {after && use.columns && <div className="note">Cột điểm sau khi lấy: {list(after.draft.columns)}.</div>}
        {after && after.extra.length > 0 && <div className="note">Lớp kia không có {after.extra.join(", ")}, nhưng lớp này đã có điểm ở đó nên vẫn giữ. Hãy xem lại trọng số.</div>}
        {after && after.fixed.length > 0 && <div className="note">{after.fixed.join(", ")}: đã có điểm hoặc đã xuất nên chỉ đổi trọng số, giữ nguyên cách tính.</div>}
        <small>Chỉ lấy thiết lập, không lấy sinh viên hay điểm của lớp kia. Điểm đã nhập ở lớp này còn nguyên.</small>
      </div>
    </Modal>
  );
}
