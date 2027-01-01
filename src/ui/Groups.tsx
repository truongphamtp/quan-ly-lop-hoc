import { useMemo, useRef, useState, type ReactNode } from "react";
import * as api from "../api";
import { addGroup, applyPasted, divide, dropOwn, groupSheet, groupsOf, inputsOf, membersOf, moveTo, ownGrades, parsePasted, removeGroup, setByGroup, setGroupGrade } from "../core/groups";
import type { Student } from "../core/types";
import { fmt, parseNum, plain } from "../core/util";
import type { Update, ViewProps } from "./App";
import { EmailView } from "./Email";
import { cellKeys, Field, Modal, NumInput, TextInput, useUi } from "./kit";

const full = (s: Student) => `${s.last} ${s.first}`;

export function GroupsView({ note, onGrade, ...p }: ViewProps & { note: Update; onGrade: () => void }) {
  const [email, setEmail] = useState(false);
  const tabs = (
    <span className="seg" role="group" aria-label="Phần đang xem">
      <button className={email ? "" : "on"} aria-pressed={!email} onClick={() => setEmail(false)}>Nhóm</button>
      <button className={email ? "on" : ""} aria-pressed={email} onClick={() => setEmail(true)}>Email</button>
    </span>
  );
  return email ? <EmailView {...p} note={note} tabs={tabs} /> : <Divide {...p} onGrade={onGrade} tabs={tabs} />;
}

/** Chia nhóm cho cả kỳ. Chọn sinh viên ở bất kỳ đâu rồi bấm vào nhóm cần chuyển tới. */
function Divide({ c, update, onGrade, tabs }: ViewProps & { onGrade: () => void; tabs: ReactNode }) {
  const ui = useUi();
  const [picked, setPicked] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [dialog, setDialog] = useState<"divide" | "paste" | null>(null);
  const groups = groupsOf(c);
  const free = membersOf(c, null);
  const q = plain(query);
  const match = (s: Student) => !q || plain(full(s)).includes(q) || s.id.includes(query.trim());
  // Bỏ người vừa huỷ lớp khỏi lựa chọn.
  const chosen = picked.filter((id) => c.students.some((s) => s.id === id && s.status === "active"));
  const toggle = (id: string) => setPicked(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]);
  const move = (group: string | null) => {
    update((d) => moveTo(d, chosen, group));
    setPicked([]);
  };
  const remove = async (id: string, name: string, count: number) => {
    if (count && !(await ui.ask({ title: `Xoá ${name}?`, text: `${count} sinh viên sẽ về danh sách chưa có nhóm. Điểm nhóm đã chấm được giữ lại cho từng người.`, ok: "Xoá nhóm" }))) return;
    update((d) => removeGroup(d, id));
  };
  const exportExcel = async () => {
    try {
      const saved = await api.saveSheets([{ name: `Nhom_${c.code || c.name}.xlsx`, sheet: groupSheet(c) }]);
      if (!saved) return;
      ui.toast("Đã lưu danh sách nhóm.");
      await api.reveal(saved[0]);
    } catch (e) {
      ui.toast(api.message(e), true);
    }
  };
  const person = (s: Student) => (
    <label className="person grow" key={s.id}>
      <input type="checkbox" checked={chosen.includes(s.id)} onChange={() => toggle(s.id)} />
      <span>{s.last} <b>{s.first}</b> <small className="id">{s.id}</small></span>
    </label>
  );
  const shownFree = free.filter(match);

  return (
    <div className="view split">
      <div className="pane">
        <div className="bar row">
          {tabs}
          <input className="grow" type="search" placeholder="Tìm sinh viên" aria-label="Tìm sinh viên" value={query} onChange={(e) => setQuery(e.target.value)} />
          <button className={groups.length ? "" : "primary"} disabled={!c.students.length} onClick={() => setDialog("divide")}>Chia ngẫu nhiên…</button>
          <button onClick={() => setDialog("paste")}>Dán từ Excel…</button>
          <button onClick={() => update((d) => void addGroup(d))}>Thêm nhóm</button>
          <button className={groups.length ? "primary" : ""} disabled={!groups.length} onClick={onGrade}>Chấm điểm nhóm</button>
          <button disabled={!groups.length} onClick={exportExcel}>Xuất Excel…</button>
        </div>
        {chosen.length > 0 && (
          <div className="bar row">
            <b className="grow">Đã chọn {chosen.length} người. Bấm “Chuyển vào đây” ở nhóm cần chuyển tới.</b>
            {chosen.some((id) => !free.some((s) => s.id === id)) && <button onClick={() => move(null)}>Đưa ra khỏi nhóm</button>}
            <button className="quiet" onClick={() => setPicked([])}>Bỏ chọn</button>
          </div>
        )}
        <div className="scroll groupview">
          <div className="card">
            <div className="row">
              <h3 className="grow">Chưa có nhóm ({free.length})</h3>
              {shownFree.length > 0 && <button className="link" onClick={() => setPicked([...new Set([...chosen, ...shownFree.map((s) => s.id)])])}>Chọn hết</button>}
            </div>
            {shownFree.map(person)}
            {!free.length && <p className="dim">{c.students.length ? "Mọi sinh viên đã có nhóm." : "Lớp chưa có sinh viên."}</p>}
          </div>
          <div className="groupgrid">
            {!groups.length && <div className="empty"><h2>Chưa chia nhóm</h2><p className="dim">Chia ngẫu nhiên, dán danh sách sinh viên tự đăng ký, hoặc thêm từng nhóm. Nhóm dùng cho cả kỳ, để chấm điểm và gọi thuyết trình.</p></div>}
            {groups.map((g) => {
              const members = membersOf(c, g.id);
              const shown = members.filter(match);
              if (q && !shown.length) return null;
              const edit = (f: (x: typeof g) => void) => update((d) => f(d.groups!.find((x) => x.id === g.id)!));
              return (
                <div className="card groupcard" key={g.id}>
                  <div className="row">
                    <TextInput className="grow strong" label={`Tên ${g.name}`} value={g.name} onChange={(v) => edit((x) => void (x.name = v.trim() || x.name))} />
                    <small>{members.length} người</small>
                    <button className="icon" aria-label={`Xoá ${g.name}`} onClick={() => remove(g.id, g.name, members.length)}>✕</button>
                  </div>
                  <TextInput label={`Đề tài ${g.name}`} placeholder="Đề tài" value={g.topic ?? ""} onChange={(v) => edit((x) => void (v.trim() ? (x.topic = v.trim()) : delete x.topic))} />
                  <div>
                    {shown.map((s) => (
                      <div className="row" key={s.id}>
                        {person(s)}
                        <button className={"icon" + (g.leader === s.id ? " star" : "")} title={g.leader === s.id ? "Nhóm trưởng" : "Đặt làm nhóm trưởng"} aria-label={`Nhóm trưởng ${full(s)}`} aria-pressed={g.leader === s.id} onClick={() => edit((x) => void (x.leader === s.id ? delete x.leader : (x.leader = s.id)))}>{g.leader === s.id ? "★" : "☆"}</button>
                      </div>
                    ))}
                  </div>
                  {chosen.length > 0 && <button className="primary" onClick={() => move(g.id)}>Chuyển vào đây</button>}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {dialog === "divide" && <DivideDialog c={c} update={update} onClose={() => { setDialog(null); setPicked([]); }} />}
      {dialog === "paste" && <PasteDialog c={c} update={update} onClose={() => { setDialog(null); setPicked([]); }} />}
    </div>
  );
}

function DivideDialog({ c, update, onClose }: ViewProps & { onClose: () => void }) {
  const groups = groupsOf(c);
  const free = membersOf(c, null);
  const active = c.students.filter((s) => s.status === "active");
  const [all, setAll] = useState(!free.length || !groups.length);
  const [by, setBy] = useState<"size" | "count">("size");
  const [n, setN] = useState(5);
  const people = all ? active : free;
  const count = Math.min(people.length, Math.max(1, by === "size" ? Math.ceil(people.length / Math.max(1, Math.round(n))) : Math.round(n)));
  const low = count ? Math.floor(people.length / count) : 0;
  const high = count ? Math.ceil(people.length / count) : 0;
  const go = () => {
    update((d) => {
      if (all) for (const g of [...groupsOf(d)]) removeGroup(d, g.id);
      divide(d, people.map((s) => s.id), count);
    });
    onClose();
  };
  return (
    <Modal title="Chia nhóm ngẫu nhiên" onClose={onClose} footer={<><button className="quiet" onClick={onClose}>Huỷ</button><button className="primary" disabled={!people.length} onClick={go}>Chia nhóm</button></>}>
      <div className="stack">
        {groups.length > 0 && (
          <Field label="Chia cho">
            <select value={all ? "all" : "free"} onChange={(e) => setAll(e.target.value === "all")}>
              <option value="free" disabled={!free.length}>{free.length} người chưa có nhóm</option>
              <option value="all">Cả lớp ({active.length} người), chia lại từ đầu</option>
            </select>
          </Field>
        )}
        <div className="grid2">
          <Field label="Chia theo">
            <select value={by} onChange={(e) => setBy(e.target.value as typeof by)}><option value="size">Số người mỗi nhóm</option><option value="count">Số nhóm</option></select>
          </Field>
          <Field label={by === "size" ? "Tối đa mỗi nhóm" : "Số nhóm"}><NumInput label="Số lượng" value={n} min={1} max={500} onChange={(v) => setN(v!)} /></Field>
        </div>
        <p>Sẽ có <b>{count} nhóm</b>, mỗi nhóm {low === high ? low : `${low} đến ${high}`} người.</p>
        {all && groups.length > 0 && <div className="note">{groups.length} nhóm hiện có sẽ bị xoá, gồm cả đề tài. Điểm nhóm đã chấm được giữ lại cho từng người.</div>}
      </div>
    </Modal>
  );
}

function PasteDialog({ c, update, onClose }: ViewProps & { onClose: () => void }) {
  const ui = useUi();
  const [raw, setRaw] = useState("");
  const p = useMemo(() => parsePasted(c, raw), [c, raw]);
  const sizes = new Map<string, { name: string; n: number }>();
  for (const r of p.rows) {
    if (!r.group) continue;
    const k = plain(r.group);
    sizes.set(k, { name: sizes.get(k)?.name ?? r.group, n: (sizes.get(k)?.n ?? 0) + 1 });
  }
  const grouped = p.rows.filter((r) => r.group).length;
  const emails = p.rows.filter((r) => r.email).length;
  const leaders = p.rows.filter((r) => r.leader).length;
  const done = [grouped && `xếp nhóm cho ${grouped} người`, emails && `lưu ${emails} email`].filter(Boolean).join(", ");
  const go = () => {
    update((d) => applyPasted(d, p));
    ui.toast(`Đã ${done}.`);
    onClose();
  };
  return (
    <Modal wide title="Dán danh sách nhóm từ Excel" onClose={onClose} footer={<><button className="quiet" onClick={onClose}>Huỷ</button><button className="primary" disabled={!p.rows.length} onClick={go}>{grouped || !emails ? "Xếp nhóm" : "Lưu email"}</button></>}>
      <div className="stack">
        <div>
          <p>Trong Excel, xếp 5 cột theo thứ tự này rồi chép và dán vào ô dưới. Chỉ hai cột đầu là bắt buộc.</p>
          <div className="tablebox example">
            <table>
              <thead><tr><th>MSSV hoặc họ tên</th><th>Nhóm (tên hoặc số)</th><th>Email</th><th>Đề tài</th><th>Nhóm trưởng (điền X)</th></tr></thead>
              <tbody>
                <tr><td>30201234567</td><td>1</td><td>ten.sinhvien@gmail.com</td><td>Thanh toán L/C</td><td>X</td></tr>
                <tr><td>Nguyễn Văn An</td><td>1</td><td>an.nguyen@gmail.com</td><td /><td /></tr>
              </tbody>
            </table>
          </div>
        </div>
        <Field label="Dán vào đây">
          <textarea autoFocus rows={8} aria-label="Danh sách nhóm" value={raw} onChange={(e) => setRaw(e.target.value)} />
        </Field>
        {p.rows.length > 0 && <div className="note ok">Nhận ra {p.rows.length} người{sizes.size > 0 && `, ${sizes.size} nhóm: ${[...sizes.values()].map((g) => `${g.name} (${g.n})`).join(", ")}`}.{emails > 0 && ` Có email của ${emails} người.`}{leaders > 0 && ` Có nhóm trưởng của ${leaders} nhóm.`}</div>}
        {p.twice.length > 0 && <div className="note">{p.twice.join(", ")} có hơn một người điền X. Ứng dụng lấy người đầu tiên.</div>}
        {grouped > 0 && p.rows.length > grouped && <div className="note">{p.rows.length - grouped} người không ghi nhóm nên chỉ lưu email.</div>}
        {p.skipped.length > 0 && <div className="note">Bỏ qua {p.skipped.length} dòng:<ul>{p.skipped.slice(0, 8).map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
      </div>
    </Modal>
  );
}

/** Bảng điểm theo nhóm: chọn cột nào chấm theo nhóm rồi nhập một điểm cho cả nhóm. */
export function GroupGrades({ c, update }: ViewProps) {
  const ui = useUi();
  const table = useRef<HTMLTableElement>(null);
  const groups = groupsOf(c);
  const inputs = c.columns.flatMap((col) => inputsOf(col).map((x) => ({ x, col, name: x === col ? col.name : `${col.name}: ${x.name}` })));
  const used = inputs.filter((i) => i.x.byGroup);
  if (!groups.length) return <div className="empty"><h2>Lớp chưa chia nhóm</h2><p className="dim">Chia nhóm trong tab Nhóm &amp; Email trước, rồi quay lại đây để chấm.</p></div>;

  const toggle = async (id: string, name: string, on: boolean) => {
    if (!on && Object.keys(c.groupGrades?.[id] ?? {}).length && !(await ui.ask({ title: `Thôi chấm “${name}” theo nhóm?`, text: "Điểm nhóm đã nhập được chép xuống từng sinh viên.", ok: "Chuyển" }))) return;
    const own = on ? ownGrades(c, id).length : 0;
    const drop = own > 0 && (await ui.ask({
      title: `“${name}” đã có điểm của ${own} người`,
      text: "Dùng điểm nhóm: xoá các điểm này, mọi người theo điểm nhóm bạn sắp nhập. Giữ điểm riêng: những người này không theo điểm nhóm.",
      ok: "Dùng điểm nhóm",
      cancel: "Giữ điểm riêng",
    }));
    update((d) => {
      setByGroup(d, id, on);
      if (drop) dropOwn(d, id);
    });
  };
  const useTeam = async (id: string, name: string, g: { id: string; name: string }, n: number) => {
    if (await ui.ask({ title: `${g.name} dùng điểm nhóm?`, text: `Điểm riêng của ${n} người ở “${name}” sẽ bị xoá, họ theo điểm của nhóm.`, ok: "Dùng điểm nhóm" })) update((d) => dropOwn(d, id, g.id));
  };
  const paste = (r0: number, k0: number, text: string) => {
    let done = 0;
    let skipped = 0;
    const edits: [string, string, number][] = [];
    text.replace(/\r/g, "").replace(/\n+$/, "").split("\n").forEach((l, i) =>
      l.split("\t").forEach((raw, j) => {
        const v = parseNum(raw);
        if (v === null) return;
        const g = groups[r0 + i];
        const f = used[k0 + j];
        if (!g || !f || isNaN(v) || v > f.col.max || f.col.lock) return void skipped++;
        edits.push([f.x.id, g.id, v]);
        done++;
      }),
    );
    if (edits.length) update((d) => edits.forEach((e) => setGroupGrade(d, ...e)));
    ui.toast(`Đã dán ${done} điểm.${skipped ? ` Bỏ qua ${skipped} ô không hợp lệ hoặc đã khoá.` : ""}`, skipped > 0);
  };
  return (
    <>
      <div className="bar">
        <div className="wrap">
          <span className="dim">Chấm theo nhóm:</span>
          {inputs.map(({ x, col, name }) => (
            <label className="row" key={x.id}><input type="checkbox" checked={!!x.byGroup} disabled={!!col.lock} onChange={(e) => toggle(x.id, name, e.target.checked)} /><span>{name || "(chưa đặt tên)"}</span></label>
          ))}
          {!inputs.length && <span className="dim">lớp chưa có cột điểm nhập tay.</span>}
        </div>
      </div>
      <div className="scroll sheet">
        {!used.length ? <p className="dim" style={{ padding: 20 }}>Chọn cột cần chấm theo nhóm ở trên. Mỗi nhóm nhập một điểm, cả nhóm cùng nhận. Ai được hưởng ít hoặc nhiều hơn thì sửa cột % trong “Theo sinh viên”.</p> : (
          <table ref={table} onKeyDown={cellKeys(table, groups.length)}>
            <thead><tr><th className="pin">Nhóm</th><th>Đề tài</th><th className="n">Số người</th>{used.map(({ x, col, name }) => <th key={x.id} className="n">{name}<br /><small>{col.lock ? "Đã xuất" : `tối đa ${fmt(col.max)}`}</small></th>)}</tr></thead>
            <tbody>
              {groups.map((g, r) => {
                const members = membersOf(c, g.id);
                return (
                  <tr key={g.id}>
                    <td className="pin"><b>{g.name}</b></td><td className="topic">{g.topic}</td><td className="n">{members.length}</td>
                    {used.map(({ x, col, name }, k) => {
                      const own = ownGrades(c, x.id, g.id).length;
                      return (
                        <td key={x.id} className="n">
                          {own > 0 && <><button className="link" disabled={!!col.lock} title="Bấm để bỏ điểm riêng và theo điểm nhóm" onClick={() => useTeam(x.id, name, g, own)}><small>{own} người điểm riêng</small></button> </>}
                          <NumInput cell={`${r}:${k}`} label={`${name}, ${g.name}`} value={c.groupGrades?.[x.id]?.[g.id] ?? null} allowEmpty min={0} max={col.max} disabled={!!col.lock} onChange={(v) => update((d) => setGroupGrade(d, x.id, g.id, v))} onPasteText={(t) => paste(r, k, t)} />
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
