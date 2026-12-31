import { useEffect, useState } from "react";
import * as api from "../api";
import { cleanTargets, readClass, toQll } from "../core/classroom";
import type { ClassRoom, Rules } from "../core/types";
import { fmt, isoToVn, today } from "../core/util";
import type { ViewProps } from "./App";
import { ShareCard, useCloud } from "./cloud";
import { ColumnsEditor } from "./ColumnsEditor";
import { Field, NumInput, TextInput, useUi, UploadIcon } from "./kit";
import { SyllabusDialog, type EditClass } from "./Syllabus";
import { SyllabusUploadDialog } from "./SyllabusUpload";
import { mydtu } from "../api";
import { TakeConfigDialog } from "./TakeConfig";
import { CodeFields } from "./CodeFields";
import { TermPicker } from "./TermPicker";

export function SettingsView({ c, update, classes, edit, onDelete }: ViewProps & { classes: ClassRoom[]; edit: EditClass; onDelete: () => void }) {
  const ui = useUi();
  const [taking, setTaking] = useState(false);
  const [sending, setSending] = useState(false);
  const [syllabus, setSyllabus] = useState(false);
  const r = c.rules;
  const link = useCloud().syncer?.links.get(c.id);
  const guest = !!link?.fileId && !link.owned;
  const rule = <K extends keyof Rules>(k: K, v: Rules[K]) => update((d) => void (d.rules[k] = v));
  const num = (k: "base" | "absent" | "excused" | "latePerAbsence" | "warnAt" | "freeAbsences", label: string, hint?: string, max = 100) => (
    <Field label={label} hint={hint}><NumInput label={label} value={r[k]} min={0} max={max} onChange={(v) => rule(k, v!)} /></Field>
  );
  const count = (ids: string[]) => ids.reduce((t, id) => t + Object.keys(c.grades[id] ?? {}).length + Object.keys(c.groupGrades?.[id] ?? {}).length, 0);
  const free = c.columns.filter((x) => !r.bonusTargets.some((t) => t.columnId === x.id));
  const targets = (f: (t: Rules["bonusTargets"]) => void) => update((d) => f(d.rules.bonusTargets));

  return (
    <div className="view">
      <div className="settings">
        <ShareCard c={c} />
        <fieldset disabled={guest}>
        <div className="card row">
          <span className="grow"><b>Lấy từ đề cương môn học</b><br /><small>Chọn file Word một lần: điền cột điểm và nội dung sổ đầu bài vào lớp{mydtu.available && ", rồi đưa đề cương lên MyDTU"}.</small></span>
          <button className="upload" onClick={() => setSyllabus(true)}><UploadIcon />Chọn đề cương…</button>
        </div>
        {mydtu.available && c.code && (
          <div className="card row">
            <span className="grow"><b>Chỉ đưa đề cương lên MyDTU</b><br /><small>Không đổi gì trong lớp trên máy này. Dùng khi lớp đã điền đề cương, hoặc khi lần đưa lên trước chưa xong.</small></span>
            <button className="upload" onClick={() => setSending(true)}><UploadIcon />Đưa lên MyDTU…</button>
          </div>
        )}
        {classes.length > 1 && (
          <div className="card row">
            <span className="grow"><b>Dùng lại thiết lập của lớp khác</b><br /><small>Lấy cột điểm, quy định chuyên cần và điểm cộng, khỏi nhập lại.</small></span>
            <button onClick={() => setTaking(true)}>Lấy từ lớp khác…</button>
          </div>
        )}
        <div className="card">
          <ColumnsEditor
            columns={c.columns}
            hasData={(col) => count([col.id, ...col.parts.map((p) => p.id)]) > 0}
            onChange={(f) => update((d) => { f(d.columns); cleanTargets(d); })}
            confirmDelete={async (ids, name) => {
              const n = count(ids);
              return !n || ui.ask({ title: `Xoá “${name}”?`, text: `${n} điểm đã nhập sẽ không còn được dùng.`, ok: "Xoá", danger: true });
            }}
          />
        </div>

        <div className="card stack">
          <h3>Chuyên cần</h3>
          <div className="grid3">
            {num("base", "Điểm ban đầu")}
            {num("absent", "Trừ mỗi buổi vắng")}
            {num("excused", "Trừ mỗi buổi có phép")}
            {num("freeAbsences", "Số lần nghỉ được miễn", "Mỗi sinh viên nghỉ bấy nhiêu lần đầu không bị trừ. Đặt 0 nếu không miễn")}
            {num("latePerAbsence", "Số lần muộn bằng 1 vắng", "Đặt 0 nếu muộn không bị trừ")}
            <Field label="Lần muộn còn lẻ">
              <select value={r.lateRemainder} onChange={(e) => rule("lateRemainder", e.target.value as Rules["lateRemainder"])}>
                <option value="ignore">Bỏ qua</option>
                <option value="prorate">Trừ theo tỷ lệ</option>
              </select>
            </Field>
            {num("warnAt", "Cảnh báo từ số buổi vắng", "Gồm cả lần được miễn. Đặt 0 để tắt")}
          </div>
        </div>

        <div className="card stack">
          <div>
            <h3>Điểm cộng</h3>
            <small>Cộng vào cột đầu tiên cho đến khi đủ điểm tối đa, phần dư chuyển sang cột tiếp theo. Cột đã xuất không nhận thêm.</small>
          </div>
          {!r.bonusTargets.length && (c.bonuses.length ? <div className="note">Chưa chọn cột nào nên điểm cộng đã ghi chưa được tính vào điểm.</div> : <span className="dim">Đang không dùng. Chỉ cần chọn cột nếu bạn có cộng điểm.</span>)}
          {r.bonusTargets.map((t, i) => {
            const name = c.columns.find((x) => x.id === t.columnId)!.name;
            return (
              <div className="row" key={t.columnId}>
                <b style={{ width: 18 }}>{i + 1}.</b>
                <span className="grow">{name}</span>
                <span className="dim">1 điểm cộng = +</span>
                <NumInput label={`Tỷ lệ cộng vào ${name}`} value={t.rate} min={0.01} max={10} onChange={(v) => targets((x) => void (x[i].rate = v!))} />
                <span className="dim">điểm</span>
                <button className="icon" aria-label={`Ưu tiên ${name} hơn`} disabled={i === 0} onClick={() => targets((x) => void x.splice(i - 1, 0, ...x.splice(i, 1)))}>↑</button>
                <button className="icon" aria-label={`Ưu tiên ${name} sau`} disabled={i === r.bonusTargets.length - 1} onClick={() => targets((x) => void x.splice(i + 1, 0, ...x.splice(i, 1)))}>↓</button>
                <button className="icon" aria-label={`Bỏ ${name}`} onClick={() => targets((x) => void x.splice(i, 1))}>✕</button>
              </div>
            );
          })}
          {free.length > 0 && (
            <select aria-label="Thêm cột nhận điểm cộng" value="" onChange={(e) => targets((x) => void x.push({ columnId: e.target.value, rate: 1 }))}>
              <option value="">Thêm cột nhận điểm cộng…</option>
              {free.map((x) => <option key={x.id} value={x.id}>{x.name || "(chưa đặt tên)"}</option>)}
            </select>
          )}
        </div>

        <div className="card stack">
          <h3>Thông tin lớp</h3>
          <div className="grid3">
            <Field label="Tên môn học"><TextInput label="Tên môn học" value={c.name} onChange={(v) => update((d) => void (d.name = v))} /></Field>
            <CodeFields lazy value={c.code} onChange={(v) => update((d) => void (d.code = v))} />
            <TermPicker term={c.term} onChange={(v) => update((d) => void (d.term = v))} />
            <Field label="Làm tròn điểm">
              <select value={r.decimals} onChange={(e) => rule("decimals", Number(e.target.value) as Rules["decimals"])}>
                <option value={0}>Số nguyên</option><option value={1}>1 chữ số thập phân</option><option value={2}>2 chữ số thập phân</option>
              </select>
            </Field>
          </div>
        </div>
        </fieldset>
        <Backups c={c} update={update} />
        <button className="remove" onClick={onDelete}>Xoá lớp này…</button>
        {syllabus && <SyllabusDialog c={c} update={update} classes={classes} edit={edit} onClose={() => setSyllabus(false)} />}
        {sending && <SyllabusUploadDialog c={c} classes={classes} onClose={() => setSending(false)} />}
        {taking && <TakeConfigDialog c={c} update={update} classes={classes} onClose={() => setTaking(false)} />}
      </div>
    </div>
  );
}

function Backups({ c, update }: ViewProps) {
  const ui = useUi();
  const [list, setList] = useState<{ day: number; data: ClassRoom }[]>([]);
  useEffect(() => {
    api.listBackups(c.id).then(
      (all) => setList(all.flatMap(([day, text]) => {
        const data = readClass(text);
        return data ? [{ day, data }] : [];
      })),
      () => setList([]),
    );
  }, [c.id]);
  const label = (day: number) => isoToVn(today(new Date(day * 86_400_000)));
  const save = async () => {
    try {
      const p = await api.saveText(`Sao_luu_${c.code || c.name}_${today()}.qll`, toQll([c]));
      if (p) ui.toast("Đã lưu bản sao.");
    } catch (e) {
      ui.toast(api.message(e), true);
    }
  };
  return (
    <div className="card stack">
      <div>
        <h3>Sao lưu</h3>
        <small>Ứng dụng tự giữ một bản cho mỗi ngày có thay đổi, tối đa 30 ngày, ngay trên máy này. Nên thỉnh thoảng lưu thêm một bản ra nơi khác.</small>
      </div>
      <div className="row">
        <button onClick={save}>Lưu bản sao (.qll)…</button>
        {list.length > 0 && (
          <select
            aria-label="Khôi phục bản sao lưu"
            value=""
            onChange={async (e) => {
              const b = list.find((x) => x.day === Number(e.target.value));
              if (b && (await ui.ask({ title: "Khôi phục bản sao lưu?", text: `Toàn bộ dữ liệu lớp, kể cả phần người dạy cùng đã nhập, quay về đầu ngày ${label(b.day)}. Có thể bấm “Hoàn tác” để trở lại hiện tại.`, ok: "Khôi phục" })))
                update((d) => {
                  for (const k of Object.keys(d)) if (!(k in b.data)) delete (d as unknown as Record<string, unknown>)[k];
                  Object.assign(d, b.data);
                });
            }}
          >
            <option value="">Quay về bản tự động…</option>
            {list.map((b) => <option key={b.day} value={b.day}>Đầu ngày {label(b.day)} ({fmt(b.data.students.filter((s) => s.status === "active").length)} sinh viên)</option>)}
          </select>
        )}
      </div>
    </div>
  );
}
