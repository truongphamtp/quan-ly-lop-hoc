import { useState } from "react";
import { produce } from "immer";
import * as api from "../api";
import { cleanTargets, copyConfig, createClass, defaultRules, makeColumn } from "../core/classroom";
import { parseRoster, type Roster } from "../core/roster";
import type { ClassRoom, Column, Rules } from "../core/types";
import { ColumnsEditor } from "./ColumnsEditor";
import { KindSelect } from "./Statement";
import { Field, FileDrop, Modal, NumInput } from "./kit";

export function NewClassDialog({ classes, onCreate, onClose }: { classes: ClassRoom[]; onCreate: (c: ClassRoom) => void; onClose: () => void }) {
  const [roster, setRoster] = useState<Roster | null>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [term, setTerm] = useState(classes.find((c) => !c.archived)?.term ?? "");
  const [kind, setKind] = useState("");
  const [source, setSource] = useState("");
  const [config, setConfig] = useState<{ columns: Column[]; rules: Rules }>(() => ({
    columns: [makeColumn("Chuyên cần", 10, "attendance")],
    rules: defaultRules(),
  }));

  const load = async (f: File) => {
    try {
      const r = parseRoster(await api.readSheet(f), f.name);
      setRoster(r);
      setError("");
      if (r.code) setCode(r.code);
      if (!name && r.code) setName(r.code);
    } catch (e) {
      setRoster(null);
      setError(api.message(e));
    }
  };

  return (
    <Modal
      wide
      title="Tạo lớp mới"
      onClose={onClose}
      footer={
        <>
          <span className="grow dim">{!roster && "Có thể tạo lớp trống rồi thêm danh sách sau."}</span>
          <button onClick={onClose}>Huỷ</button>
          <button className="primary" disabled={!name.trim()} onClick={() => onCreate(createClass({ name, code, term, roster, kind, ...config }))}>Tạo lớp</button>
        </>
      }
    >
      <div className="stack">
        <FileDrop onFiles={([f]) => load(f)}>
          {roster ? (
            <b>{roster.students.length} sinh viên, {roster.sessions.length} buổi học. Bấm để chọn file khác.</b>
          ) : (
            "Kéo file danh sách (DiemDanh_….xls) vào đây, hoặc bấm để chọn"
          )}
        </FileDrop>
        {error && <div className="note bad">{error}</div>}
        {roster?.problems.map((p) => <div className="note" key={p}>{p}</div>)}
        <div className="grid2">
          <Field label="Tên lớp"><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ví dụ: Thanh toán quốc tế" /></Field>
          <Field label="Mã lớp"><input value={code} onChange={(e) => setCode(e.target.value)} /></Field>
          <Field label="Học kỳ"><input list="terms" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Ví dụ: HK2 2026-2027" /></Field>
          <Field label="Loại hình" hint="Dùng cho phiếu kê khối lượng của học kỳ"><KindSelect value={kind} onChange={setKind} /></Field>
        </div>
        <label className="row">
          <span>Mỗi sinh viên được miễn trừ điểm</span>
          <NumInput label="Số lần nghỉ được miễn" value={config.rules.freeAbsences} min={0} max={100} onChange={(v) => setConfig(produce(config, (d) => void (d.rules.freeAbsences = v!)))} />
          <span>lần nghỉ đầu tiên</span>
        </label>
        {classes.length > 0 && (
          <Field label="Cột điểm và quy định">
            <select
              value={source}
              onChange={(e) => {
                setSource(e.target.value);
                const from = classes.find((c) => c.id === e.target.value);
                setConfig(from ? copyConfig(from) : { columns: [makeColumn("Chuyên cần", 10, "attendance")], rules: defaultRules() });
              }}
            >
              <option value="">Tạo mới</option>
              {classes.map((c) => <option key={c.id} value={c.id}>Chép từ lớp {c.name}</option>)}
            </select>
          </Field>
        )}
        <div className="card">
          <ColumnsEditor
            columns={config.columns}
            onChange={(f) => setConfig(produce(config, (d) => { f(d.columns); cleanTargets(d); }))}
          />
        </div>
        <small>Mức trừ khi vắng, muộn và cách cộng điểm sửa được trong “Quy định &amp; cài đặt” sau khi tạo lớp.</small>
      </div>
    </Modal>
  );
}
