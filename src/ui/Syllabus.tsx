import { useMemo, useState } from "react";
import * as api from "../api";
import { defaultHeader, hoursOf } from "../core/logbook";
import { classKind } from "../core/logbook";
import { addColumns, applySyllabus, bySchool, similarClass, parseSyllabus, isWritten, previewContent, sameSubject, type ContentMode, type Syllabus } from "../core/syllabus";
import type { ClassRoom } from "../core/types";
import { fmt, isoToVn } from "../core/util";
import type { ViewProps } from "./App";
import { useCloud } from "./cloud";
import { SyllabusUploadDialog } from "./SyllabusUpload";
import { FileDrop, Modal, NumInput, TextInput, useUi } from "./kit";

export const readSyllabus = async (f: File) => parseSyllabus(await api.readWord(f));
export const subjectOf = (c: ClassRoom) => defaultHeader(c, "").subjectCode;

/** Kiểu ghi nội dung, nhớ cho lần sau. Mặc định chỉ ghi chương vì luôn vừa ô của sổ. */
export const savedMode = (): ContentMode => (localStorage.getItem("kieu-noi-dung") === "text" ? "text" : "chapter");
export function ModeSelect({ value, onChange }: { value: ContentMode; onChange: (m: ContentMode) => void }) {
  return (
    <select aria-label="Cách ghi nội dung" value={value} onChange={(e) => { localStorage.setItem("kieu-noi-dung", e.target.value); onChange(e.target.value as ContentMode); }}>
      <option value="chapter">Chỉ ghi chương (Chương 1, Chương 2…)</option>
      <option value="text">Ghi nội dung của chương</option>
    </select>
  );
}

export type EditClass = (id: string, f: (c: ClassRoom) => void) => void;

/** Lấy cột điểm và nội dung các buổi từ đề cương, xem trước rồi mới ghi vào lớp. */
export function SyllabusDialog({ c, update, classes, edit, onClose }: ViewProps & { classes: ClassRoom[]; edit: EditClass; onClose: () => void }) {
  const ui = useUi();
  // Mở lại đề cương lớp này đã dùng, chưa có thì mượn của lớp cùng môn.
  const [lender] = useState(() => (c.syllabus ? undefined : similarClass(classes.filter((x) => x.id !== c.id), c.code, classKind(c), c.term)));
  const [s, setS] = useState<Syllabus | null>(c.syllabus ?? lender?.syllabus ?? null);
  const [picked, setPicked] = useState(false);
  const toItems = (x: Syllabus | null) => (x?.items ?? []).map((i) => ({ ...i, on: !i.school }));
  const [items, setItems] = useState(() => toItems(s));
  const [content, setContent] = useState(!s || s.topics.length > 0);
  const [overwrite, setOverwrite] = useState(false);
  const [mode, setMode] = useState(savedMode);
  const [also, setAlso] = useState<string[]>([]);
  const [error, setError] = useState("");
  /** File Word vừa chọn, để đưa tiếp lên MyDTU mà không phải chọn lại. */
  const [file, setFile] = useState<File | null>(null);
  const [send, setSend] = useState(true);
  const [sending, setSending] = useState<string[] | null>(null);

  const load = async (f: File) => {
    try {
      const x = await readSyllabus(f);
      setS(x);
      setItems(toItems(x));
      setPicked(true);
      setFile(f);
      setContent(x.topics.length > 0);
      setError("");
    } catch (e) {
      setS(null);
      setFile(null);
      setError(api.message(e));
    }
  };
  const twins = classes.filter((x) => x.id !== c.id && !x.archived && !!subjectOf(c) && subjectOf(x) === subjectOf(c));
  const plan = useMemo(() => (s ? previewContent(c, s.topics, overwrite, mode) : []), [c, s, overwrite, mode]);
  const total = s?.topics.reduce((t, x) => t + x.hours, 0) ?? 0;
  const scheduled = c.sessions.reduce((t, x) => t + hoursOf(x).length, 0);
  const written = c.sessions.filter((x) => isWritten(c, x)).length;
  // Lớp do người khác chia sẻ thì chỉ chủ lớp sửa được cột điểm.
  const links = useCloud().syncer?.links;
  const guest = (id: string) => !!links?.get(id)?.fileId && !links.get(id)!.owned;
  const chosen = guest(c.id) ? [] : items.filter((x) => x.on && x.name.trim());
  const after = useMemo(() => {
    const cols = JSON.parse(JSON.stringify(c.columns)) as ClassRoom["columns"];
    addColumns(cols, chosen);
    return cols;
  }, [c, items]);
  /** Nhớ cả chỗ người dùng đã sửa, để lớp mượn đề cương được đúng như vậy. */
  const kept = (): Syllabus => ({ ...s!, items: items.filter((x) => x.name.trim()).map((x) => ({ name: x.name.trim(), weight: x.weight, school: !x.on })) });
  const sum = after.reduce((t, x) => t + x.weight, 0);
  const setItem = (i: number, patch: Partial<(typeof items)[number]>) => setItems(items.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const canSend = !!s && !!file && api.mydtu.available && !!c.code && sameSubject(s, subjectOf(c));
  const willSend = canSend && send;
  const fills = chosen.length > 0 || (content && plan.some(Boolean));

  // Đã điền xong vào lớp trên máy; MyDTU có lỗi thì lớp vẫn đủ đề cương.
  if (sending && file) return <SyllabusUploadDialog c={c} classes={classes} file={file} ids={sending} onClose={onClose} />;
  return (
    <Modal
      wide
      title="Lấy từ đề cương môn học"
      onClose={onClose}
      footer={
        <>
          <span className="grow" />
          <button className="quiet" onClick={onClose}>Huỷ</button>
          <button
            className="primary"
            disabled={!s || (!fills && !willSend)}
            onClick={() => {
              // Lớp đang mở sửa sau cùng để vẫn hoàn tác được.
              for (const id of also) edit(id, (d) => applySyllabus(d, kept(), { items: guest(id) ? [] : items.filter((x) => x.on && x.name.trim()), content, overwrite, mode }));
              update((d) => applySyllabus(d, kept(), { items: chosen, content, overwrite, mode }));
              ui.toast(also.length ? `Đã điền theo đề cương cho ${also.length + 1} lớp.` : "Đã điền theo đề cương. Bấm “Hoàn tác” nếu muốn quay lại.");
              if (willSend) setSending([c.id, ...also]);
              else onClose();
            }}
          >
            {willSend ? "Điền vào lớp, rồi đưa lên MyDTU" : "Điền vào lớp"}
          </button>
        </>
      }
    >
      <div className="stack">
        <FileDrop accept=".doc,.docx" onFiles={([f]) => load(f)}>
          {s ? <b>{[s.code, s.title].filter(Boolean).join(" – ") || "Đã đọc đề cương"}. Bấm để chọn file khác.</b> : "Kéo file đề cương (.doc, .docx) vào đây, hoặc bấm để chọn"}
        </FileDrop>
        {error && <div className="note bad">{error}</div>}
        {s && !picked && <div className="note ok">{lender ? `Đang dùng đề cương của lớp ${lender.code || lender.name}, không cần tải lại.` : "Đây là đề cương lớp này đã dùng."} Muốn dùng đề cương khác thì chọn file ở trên.</div>}
        {s && !sameSubject(s, subjectOf(c)) && <div className="note bad">Đề cương này là của môn {s.code}, còn lớp đang mở là {subjectOf(c)}. Hãy kiểm tra lại trước khi điền.</div>}
        {s && guest(c.id) && <div className="note">Lớp này do người khác chia sẻ nên chỉ điền nội dung sổ đầu bài, không đổi cột điểm.</div>}
        {s && !guest(c.id) && (
          <div className="card stack">
            <h3>Cột điểm</h3>
            {!items.length && <span className="dim">Không nhận ra cơ cấu đánh giá trong đề cương.</span>}
            {items.map((x, i) => (
              <div className="row" key={i}>
                <input type="checkbox" aria-label={`Thêm cột ${x.name}`} checked={x.on} onChange={(e) => setItem(i, { on: e.target.checked })} />
                <TextInput className="grow" label="Tên cột" value={x.name} onChange={(v) => setItem(i, { name: v })} />
                <NumInput label={`Trọng số ${x.name}`} value={x.weight} min={0} max={100} onChange={(v) => setItem(i, { weight: v! })} />
                <span className="dim">%</span>
                {x.school && bySchool(x.name, false) && <small>Trường nhập</small>}
              </div>
            ))}
            {items.length > 0 && <small>Điểm thi cuối kỳ do trường nhập nên không chọn sẵn. Cột lớp đã có thì chỉ đổi trọng số, điểm đã nhập còn nguyên.</small>}
            {items.length > 0 && <div className={"note" + (sum > 100 ? " bad" : "")}>Cột điểm của lớp sau khi điền: {after.map((x) => `${x.name} ${fmt(x.weight)}%`).join(", ")}. Tổng {fmt(sum)}%{sum > 100 && ", vượt 100%. Hãy xoá cột thừa trong Quy định & cài đặt"}.</div>}
          </div>
        )}
        {s && (
          <div className="card stack">
            <label className="row">
              <input type="checkbox" checked={content} disabled={!s.topics.length} onChange={(e) => setContent(e.target.checked)} />
              <h3 className="grow">Nội dung sổ đầu bài</h3>
            </label>
            {!s.topics.length ? (
              <span className="dim">Không nhận ra chương trình học trong đề cương.</span>
            ) : (
              <>
                <small>{s.topics.length} nội dung, {fmt(total)} giờ. Lịch của lớp có {c.sessions.length} buổi, {scheduled} giờ{c.sessions.length > 0 && total !== scheduled && ", nên thời lượng được chia lại cho vừa lịch"}.</small>
                <label className="row"><span>Cách ghi</span><ModeSelect value={mode} onChange={setMode} /></label>
                {mode === "text" && <small>Buổi nào ghi đủ nội dung mà dài quá ô của sổ thì chỉ ghi số chương.</small>}
                {written > 0 && (
                  <label className="row">
                    <input type="checkbox" checked={overwrite} disabled={!content} onChange={(e) => setOverwrite(e.target.checked)} />
                    <span>Ghi đè cả {written} buổi bạn đã tự viết nội dung</span>
                  </label>
                )}
                {content && c.sessions.length > 0 && (
                  <div className="tablebox plan">
                    <table>
                      <thead><tr><th>Buổi</th><th>Ngày</th><th className="n">Giờ</th><th style={{ width: "80%" }}>Nội dung bài giảng</th></tr></thead>
                      <tbody>
                        {c.sessions.map((x, i) => (
                          <tr key={x.id}><td>{i + 1}</td><td>{isoToVn(x.date)}</td><td className="n">{hoursOf(x).length}</td><td className={plan[i] === null ? "dim" : ""}>{plan[i] ?? `${x.content} (giữ nguyên)`}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>
        )}
        {canSend && (
          <label className="card row">
            <input type="checkbox" checked={send} onChange={(e) => setSend(e.target.checked)} />
            <span className="grow"><b>Đưa luôn đề cương này lên MyDTU</b><br /><small>Bước sau cho xem trước từng lớp. Ứng dụng chỉ lưu lên MyDTU khi bạn bấm.</small></span>
          </label>
        )}
        {s && twins.length > 0 && (
          <div className="card stack">
            <h3>Điền luôn cho lớp cùng môn</h3>
            {twins.map((x) => (
              <label className="row" key={x.id}>
                <input type="checkbox" checked={also.includes(x.id)} onChange={(e) => setAlso(e.target.checked ? [...also, x.id] : also.filter((id) => id !== x.id))} />
                <span>{x.name} <span className="dim">{x.code}</span></span>
              </label>
            ))}
            <small>Nội dung được chia theo lịch riêng của từng lớp.</small>
          </div>
        )}
      </div>
    </Modal>
  );
}
