import { useEffect, useRef, useState } from "react";
import { produce } from "immer";
import * as api from "../api";
import { cleanTargets, copyConfig, createClass, defaultRules, makeColumn } from "../core/classroom";
import { parseRoster, type Roster } from "../core/roster";
import { creditsOf, findSubject, kindOf, plannedHours, splitCode } from "../core/subjects";
import type { ClassRoom, Column, Rules } from "../core/types";
import { ColumnsEditor } from "./ColumnsEditor";
import { KindSelect } from "./Statement";
import { Field, FileDrop, Modal, NumInput } from "./kit";
import { addColumns, applySyllabus, sameSubject, similarClass, type Syllabus } from "../core/syllabus";
import { ModeSelect, readSyllabus, savedMode } from "./Syllabus";
import { defaultTerm } from "../core/term";
import { CodeFields } from "./CodeFields";
import { TermPicker } from "./TermPicker";

export function NewClassDialog({ classes, onCreate, onClose }: { classes: ClassRoom[]; onCreate: (c: ClassRoom) => void; onClose: () => void }) {
  const [roster, setRoster] = useState<Roster | null>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [term, setTerm] = useState(() => defaultTerm(classes.find((c) => !c.archived)?.term ?? ""));
  const [kind, setKind] = useState("");
  const [source, setSource] = useState("");
  const [config, setConfig] = useState<{ columns: Column[]; rules: Rules }>(() => ({
    columns: [makeColumn("Chuyên cần", 10, "attendance")],
    rules: defaultRules(),
  }));

  /** Tên và loại hình ứng dụng tự điền; người dùng đã sửa thì không ghi đè. */
  const auto = useRef({ name: "", kind: "" });
  const applyCode = (next: string, fallback = "") => {
    setCode(next);
    const s = findSubject(next);
    const fill = { name: s?.name || fallback, kind: kindOf(next) };
    if (!name || name === auto.current.name) setName(fill.name);
    if (!kind || kind === auto.current.kind) setKind(fill.kind);
    auto.current = fill;
  };
  const credits = creditsOf(code, kind);
  const kinds = Object.keys(findSubject(code)?.credits ?? {});

  const load = async (f: File) => {
    try {
      const r = parseRoster(await api.readSheet(f), f.name);
      setRoster(r);
      setError("");
      // Môn không có trong danh mục thì tạm lấy mã làm tên.
      if (r.code) applyCode(r.code, r.code);
    } catch (e) {
      setRoster(null);
      setError(api.message(e));
    }
  };

  const [syllabus, setSyllabus] = useState<Syllabus | null>(null);
  const [syllabusError, setSyllabusError] = useState("");
  /** Mã các cột do đề cương thêm vào, để chọn lại file khác thì bỏ cột của file cũ. */
  const fromSyllabus = useRef<string[]>([]);
  const withSyllabus = (base: typeof config, s: Syllabus) =>
    produce(base, (d) => {
      d.columns = d.columns.filter((x) => !fromSyllabus.current.includes(x.id));
      const before = d.columns.map((x) => x.id);
      addColumns(d.columns, s.items.filter((x) => !x.school));
      fromSyllabus.current = d.columns.map((x) => x.id).filter((id) => !before.includes(id));
      cleanTargets(d);
    });
  /** Đề cương đang dùng là của lớp nào cho mượn; null khi người dùng tự tải file. */
  const [lender, setLender] = useState<ClassRoom | null>(null);
  /** Người dùng đã tải file riêng hoặc đã bỏ đề cương thì không tự lấy nữa. */
  const [ownChoice, setOwnChoice] = useState(false);
  const dropSyllabus = () => {
    setSyllabus(null);
    setLender(null);
    setConfig(produce(config, (d) => {
      d.columns = d.columns.filter((x) => !fromSyllabus.current.includes(x.id));
      fromSyllabus.current = [];
      cleanTargets(d);
    }));
  };
  const similar = ownChoice ? undefined : similarClass(classes, code, kind, term);
  useEffect(() => {
    if (ownChoice) return;
    if (similar) {
      setSyllabus(similar.syllabus!);
      setLender(similar);
      setSyllabusError("");
      setConfig(withSyllabus(config, similar.syllabus!));
    } else if (lender) dropSyllabus();
  }, [similar?.id, ownChoice]);
  const loadSyllabus = async (f: File) => {
    try {
      const s = await readSyllabus(f);
      setOwnChoice(true);
      setLender(null);
      setSyllabus(s);
      setSyllabusError("");
      setConfig(withSyllabus(config, s));
      if (!code && s.code) applyCode(s.code);
    } catch (e) {
      setSyllabusError(api.message(e));
    }
  };
  const [mode, setMode] = useState(savedMode);
  const create = () => {
    const c = createClass({ name, code, term, roster, kind, ...config });
    // Cột điểm đã nằm trong phần cấu hình ở trên, chỉ còn nội dung các buổi.
    if (syllabus) applySyllabus(c, syllabus, { items: [], content: true, overwrite: false, mode });
    onCreate(c);
  };

  return (
    <Modal
      wide
      title="Tạo lớp mới"
      onClose={onClose}
      footer={
        <>
          <span className="grow dim">{!roster && "Có thể tạo lớp trống rồi thêm danh sách sau."}</span>
          <button className="quiet" onClick={onClose}>Huỷ</button>
          <button className="primary" disabled={!name.trim()} onClick={create}>Tạo lớp</button>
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
        <FileDrop accept=".doc,.docx" onFiles={([f]) => loadSyllabus(f)}>
          {syllabus ? (
            <b>Đề cương {syllabus.code || syllabus.title}: {syllabus.items.length} mục đánh giá, {syllabus.topics.length} nội dung. Bấm để chọn file khác.</b>
          ) : (
            "Kéo đề cương môn học (.doc, .docx) vào đây, hoặc bấm để chọn. Không bắt buộc"
          )}
        </FileDrop>
        {syllabusError && <div className="note bad">{syllabusError}</div>}
        {syllabus && !sameSubject(syllabus, code) && <div className="note bad">Đề cương là của môn {syllabus.code}, khác với mã lớp {code}. Hãy kiểm tra lại.</div>}
        {lender && (
          <div className="note ok row">
            <span className="grow">Tự lấy đề cương của lớp {lender.code || lender.name}, không cần tải lại.</span>
            <button className="quiet" onClick={() => { setOwnChoice(true); dropSyllabus(); }}>Không dùng</button>
          </div>
        )}
        {syllabus && <div className="note">Đã thêm cột điểm theo đề cương vào bên dưới{syllabus.items.some((x) => x.school) && `, trừ ${syllabus.items.filter((x) => x.school).map((x) => x.name).join(", ")} do trường nhập`}. {syllabus.topics.length > 0 && "Nội dung sổ đầu bài sẽ được điền vào các buổi khi tạo lớp."}</div>}
        {syllabus && syllabus.topics.length > 0 && <Field label="Nội dung sổ đầu bài" hint={mode === "text" ? "Buổi nào dài quá ô của sổ thì chỉ ghi số chương" : undefined}><ModeSelect value={mode} onChange={setMode} /></Field>}
        <div className="grid2">
          <Field label="Tên môn học"><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ví dụ: Thanh toán quốc tế" /></Field>
          <CodeFields value={code} onChange={(v) => applyCode(v)} />
          <TermPicker term={term} onChange={setTerm} />
          <Field label="Loại hình" hint={credits !== undefined ? `${credits} tín chỉ, ${plannedHours(splitCode(code)?.number ?? "", credits)} giờ theo quy định` : kinds.length > 1 ? `Môn này có ${kinds.join(", ")}, chưa đoán được từ mã lớp. Chọn đúng loại để lấy số tín chỉ.` : "Dùng cho phiếu kê khối lượng của học kỳ"}><KindSelect value={kind} onChange={setKind} /></Field>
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
                const base = from ? copyConfig(from) : { columns: [makeColumn("Chuyên cần", 10, "attendance")], rules: defaultRules() };
                setConfig(syllabus ? withSyllabus(base, syllabus) : base);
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
