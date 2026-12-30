import { useState } from "react";
import { makeColumn } from "../core/classroom";
import type { Column } from "../core/types";
import { fmt, newId, plain } from "../core/util";
import type { ViewProps } from "./App";
import { Field, Modal, NumInput } from "./kit";

export function AddColumnDialog({ c, update, onClose }: ViewProps & { onClose: () => void }) {
  const [name, setName] = useState("");
  const [weight, setWeight] = useState(0);
  const [kind, setKind] = useState<Column["kind"]>("manual");
  const [parts, setParts] = useState(2);
  const exists = !!name.trim() && c.columns.some((x) => plain(x.name) === plain(name));
  const sum = c.columns.reduce((t, x) => t + x.weight, 0) + weight;
  const ok = !!name.trim() && !exists;
  const add = () => {
    const col = makeColumn(name.trim(), weight, kind);
    if (kind === "average") col.parts = Array.from({ length: Math.round(parts) }, (_, i) => ({ id: newId(), name: `Bài ${i + 1}`, weight: 1 }));
    update((d) => void d.columns.push(col));
    onClose();
  };
  return (
    <Modal
      title="Thêm cột điểm"
      onClose={onClose}
      footer={
        <>
          <button className="quiet" onClick={onClose}>Huỷ</button>
          <button className="primary" disabled={!ok} onClick={add}>Thêm cột</button>
        </>
      }
    >
      <div className="stack">
        <Field label="Tên cột" hint={exists ? "Lớp đã có cột này." : "Nên đặt giống tên cột trên hệ thống để tự nhận file khi xuất điểm."}>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && ok && add()} />
        </Field>
        <Field label="Cách tính">
          <select value={kind} onChange={(e) => setKind(e.target.value as Column["kind"])}>
            <option value="manual">Nhập điểm trực tiếp</option>
            <option value="average">Trung bình nhiều bài</option>
            <option value="attendance">Tính từ chuyên cần</option>
          </select>
        </Field>
        <div className="grid2">
          <Field label="Trọng số (%)" hint={`Tổng sau khi thêm: ${fmt(sum)}%`}>
            <NumInput label="Trọng số" value={weight} min={0} max={100} onChange={(v) => setWeight(v!)} />
          </Field>
          {kind === "average" && (
            <Field label="Số bài" hint="Đổi tên và hệ số từng bài trong phần quy định.">
              <NumInput label="Số bài" value={parts} min={1} max={20} onChange={(v) => setParts(v!)} />
            </Field>
          )}
        </div>
      </div>
    </Modal>
  );
}
