import { useEffect, useMemo, useRef, useState } from "react";
import * as api from "../api";
import { groupsOf, membersOf } from "../core/groups";
import * as mail from "../core/mail";
import { mailHtml } from "../core/mailHtml";
import type { ClassRoom, MailRecord, Student } from "../core/types";
import { fmt, isoToVn, newId, plain } from "../core/util";
import type { Update, ViewProps } from "./App";
import { useCloud } from "./cloud";
import { cellKeys, Field, Modal, UploadIcon, useUi } from "./kit";

type Scope = "all" | "leaders";
const SCOPES: [Scope, string][] = [["all", "Cả nhóm"], ["leaders", "Chỉ nhóm trưởng"]];
const day = (iso: string) => {
  const d = new Date(iso);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(d.getDate())}/${two(d.getMonth() + 1)}`;
};
const time = (iso: string) => `${new Date(iso).toTimeString().slice(0, 5)}, ${day(iso)}/${new Date(iso).getFullYear()}`;
const names = (list: { name: string }[], max = 6) => list.slice(0, max).map((x) => x.name).join(", ") + (list.length > max ? ` và ${list.length - max} người nữa` : "");
const people = (list: Student[], max?: number) => names(list.map((s) => ({ name: mail.fullName(s) })), max);

const ScopeSwitch = ({ scope, onChange }: { scope: Scope; onChange: (s: Scope) => void }) => (
  <span className="seg" role="group" aria-label="Gửi cho">
    {SCOPES.map(([id, label]) => <button key={id} className={scope === id ? "on" : ""} aria-pressed={scope === id} onClick={() => onChange(id)}>{label}</button>)}
  </span>
);

/** Ô email: chỉ ghi khi rời ô, để danh sách không đổi trong lúc đang gõ. */
function EmailInput({ value, bad, label, cell, onChange }: { value: string; bad: boolean; label: string; cell: string; onChange: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      type="email" autoCapitalize="none" autoCorrect="off" spellCheck={false}
      className={bad && draft === null ? "bad" : ""} aria-label={label} placeholder="Chưa có email" data-cell={cell}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== null && draft !== value) onChange(draft);
        setDraft(null);
      }}
    />
  );
}

/** Thư soạn dở của từng lớp, giữ lại khi đóng hộp thoại hoặc sang tab khác. */
const drafts = new Map<string, Draft>();
interface Draft extends mail.Draft {
  template: string;
  files: File[];
}

export function EmailView({ c, update, note, group }: ViewProps & { note: Update; group?: string }) {
  const table = useRef<HTMLTableElement>(null);
  const [query, setQuery] = useState("");
  const [onlyBad, setOnlyBad] = useState(false);
  const [scope, setScope] = useState<Scope>("all");
  const [picked, setPicked] = useState(() => (group ? membersOf(c, group).map((s) => s.id) : []));
  const [teams, setTeams] = useState<string[]>([]);
  const before = useRef<{ teams: string; picked: string[] } | null>(null);
  /** Soạn tiếp cho những người chưa nhận được của một đợt thư cũ. */
  const [again, setAgain] = useState<{ id: string; people: string[] } | null>(null);
  const [dialog, setDialog] = useState<"paste" | "log" | "compose" | null>(null);

  const groups = groupsOf(c);
  const active = c.students.filter((s) => s.status === "active");
  const bad = useMemo(() => mail.issues(c), [c]);
  const { leaders, without } = mail.leadersOf(c, teams);
  const chosen = scope === "leaders" ? leaders : active.filter((s) => picked.includes(s.id));
  const count = chosen.filter(mail.reachable).length;
  const missed = mail.absentLast(c);
  const limit = mail.atLimit(c);
  const ids = (g: string) => membersOf(c, g).map((s) => s.id);
  const whole = (g: string) => scope === "leaders" ? teams.includes(g) : ids(g).length > 0 && ids(g).every((x) => picked.includes(x));
  const flip = (all: string[], x: string) => (all.includes(x) ? all.filter((y) => y !== x) : [...all, x]);

  const change = (next: Scope) => {
    if (next === scope) return;
    if (next === "leaders") {
      const t = groups.filter((g) => ids(g.id).some((x) => picked.includes(x))).map((g) => g.id);
      before.current = { teams: t.join(), picked };
      setTeams(t);
    } else if (before.current?.teams === teams.join()) setPicked(before.current.picked);
    else setPicked(teams.flatMap(ids));
    setScope(next);
  };
  const only = (list: string[]) => {
    setScope("all");
    setPicked(list);
  };
  const toggle = (s: Student) => (scope === "leaders" ? setTeams(flip(teams, s.group!)) : setPicked(flip(picked, s.id)));
  const pickable = (s: Student) => mail.reachable(s) && (scope === "all" || mail.isLeader(c, s));
  const on = (s: Student) => chosen.includes(s) && mail.reachable(s);

  const q = plain(query);
  const rows = active.filter((s) => (!onlyBad || bad.has(s.id)) && (!q || plain(mail.fullName(s)).includes(q) || s.id.includes(query.trim()) || s.email?.includes(query.trim().toLowerCase())));
  const free = rows.filter(pickable);
  const everyone = free.length > 0 && free.every(on);
  const toggleAll = () => {
    const now = free.map((s) => (scope === "leaders" ? s.group! : s.id));
    const set = scope === "leaders" ? setTeams : setPicked;
    set((all) => (everyone ? all.filter((x) => !now.includes(x)) : [...new Set([...all, ...now])]));
  };
  const tally = (kind: mail.Issue["kind"]) => [...bad.values()].filter((x) => x.kind === kind).length;
  const summary = ([["missing", "người chưa có email"], ["bad", "email sai dạng"], ["typo", "email có thể gõ nhầm"], ["twice", "người dùng chung email"]] as const)
    .flatMap(([k, label]) => (tally(k) ? [`${tally(k)} ${label}`] : [])).join(", ");

  return (
    <div className="view split">
      <div className="pane mailpane">
        <div className="bar row">
          <input className="grow" type="search" placeholder="Tìm sinh viên" aria-label="Tìm sinh viên" value={query} onChange={(e) => setQuery(e.target.value)} />
          <button onClick={() => setDialog("paste")}>Dán email từ Excel…</button>
          <button disabled={!c.mails?.length} onClick={() => setDialog("log")}>Thư đã gửi</button>
          <button className="primary" disabled={!count} onClick={() => { setAgain(null); setDialog("compose"); }}>{count ? `Soạn thư cho ${count} người…` : "Soạn thư…"}</button>
        </div>
        <div className="bar row picks">
          <span className="dim">Chọn nhanh:</span>
          <button className="quiet" disabled={scope === "leaders" && !groups.length} onClick={() => (scope === "leaders" ? setTeams(groups.map((g) => g.id)) : setPicked(active.map((s) => s.id)))}>{scope === "leaders" ? "Mọi nhóm" : "Cả lớp"}</button>
          {groups.map((g) => (
            <button key={g.id} className={whole(g.id) ? "" : "quiet"} aria-pressed={whole(g.id)} onClick={() => scope === "leaders" ? setTeams(flip(teams, g.id)) : setPicked(whole(g.id) ? picked.filter((x) => !ids(g.id).includes(x)) : [...new Set([...picked, ...ids(g.id)])])}>{g.name}</button>
          ))}
          {groups.length > 0 && <ScopeSwitch scope={scope} onChange={change} />}
          {missed.session && <button className="quiet" title={`Buổi ${isoToVn(missed.session.date)}, kể cả có phép`} disabled={!missed.ids.length} onClick={() => only(missed.ids)}>Vắng buổi gần nhất ({missed.ids.length})</button>}
          {c.rules.warnAt > 0 && <button className="quiet" title={`Vắng từ ${fmt(c.rules.warnAt)} buổi, theo mức cảnh báo trong Quy định & cài đặt`} disabled={!limit.length} onClick={() => only(limit)}>Sắp quá số buổi vắng ({limit.length})</button>}
          {(picked.length > 0 || teams.length > 0) && <button className="quiet" onClick={() => { setPicked([]); setTeams([]); }}>Bỏ chọn</button>}
        </div>
        {scope === "leaders" && without.map((g) => (
          <div className="note row" key={g.id}>
            <span className="grow">{g.name} chưa có nhóm trưởng nên chưa gửi được.</span>
            <select aria-label={`Nhóm trưởng ${g.name}`} value="" onChange={(e) => update((d) => void (d.groups!.find((x) => x.id === g.id)!.leader = e.target.value))}>
              <option value="">Chọn nhóm trưởng…</option>
              {membersOf(c, g.id).map((s) => <option key={s.id} value={s.id}>{mail.fullName(s)}</option>)}
            </select>
          </div>
        ))}
        {(bad.size > 0 || onlyBad) && (
          <div className="note row">
            <span className="grow">{summary ? `${summary}.` : "Mọi email đều ổn."}</span>
            <button className="link" onClick={() => setOnlyBad(!onlyBad)}>{onlyBad ? "Xem cả lớp" : "Chỉ xem người cần sửa"}</button>
          </div>
        )}
        <div className="scroll sheet">
          <table className="mails" ref={table} onKeyDown={cellKeys(table, rows.length)}>
            <thead>
              <tr>
                <th><input type="checkbox" aria-label="Chọn tất cả người đang hiện" disabled={!free.length} checked={everyone} onChange={toggleAll} /></th>
                <th>Họ tên</th><th>Mã sinh viên</th><th>Nhóm</th><th>Email</th><th>Thư gần nhất</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s, i) => {
                const issue = bad.get(s.id);
                const last = mail.lastMail(c, s.id);
                const g = groups.find((x) => x.id === s.group);
                return (
                  <tr key={s.id}>
                    <td><input type="checkbox" aria-label={`Chọn ${mail.fullName(s)}`} disabled={!pickable(s)} checked={on(s)} onChange={() => toggle(s)} /></td>
                    <td>{s.last} <b>{s.first}</b></td>
                    <td className="id">{s.id}</td>
                    <td className={g ? "" : "dim"}>{g ? g.name : "Chưa có nhóm"}{g?.leader === s.id && <span className="leader" title="Nhóm trưởng"> ★</span>}</td>
                    <td>
                      <EmailInput label={`Email ${mail.fullName(s)}`} cell={`${i}:0`} value={s.email ?? ""} bad={issue?.kind === "bad"} onChange={(v) => update((d) => mail.setEmail(d, s.id, v))} />
                      {issue && issue.kind !== "missing" && <small className={issue.kind === "bad" ? "badtext" : ""}>{issue.text} {issue.fix && <button className="link" onClick={() => update((d) => mail.setEmail(d, s.id, issue.fix!))}>Sửa lại</button>}</small>}
                    </td>
                    <td className="dim">{last ? `${mail.titleOf(last, s.id)}, ${day(last.at)}` : "Chưa gửi"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && <div className="empty"><p className="dim">{active.length ? "Không có ai khớp." : "Lớp chưa có sinh viên."}</p></div>}
        </div>
      </div>
      {dialog === "paste" && <PasteEmails c={c} update={update} onClose={() => setDialog(null)} />}
      {dialog === "log" && <LogDialog c={c} onClose={() => setDialog(null)} onAgain={(m, list) => {
        drafts.set(c.id, { subject: m.subject, body: m.body, template: "", files: [] });
        setAgain({ id: m.id, people: list });
        setDialog("compose");
      }} />}
      {dialog === "compose" && (
        <ComposeDialog
          c={c} note={note} again={again?.id}
          to={again ? active.filter((s) => again.people.includes(s.id)) : chosen}
          without={again || scope === "all" ? [] : without.map((g) => g.name)}
          scope={scope}
          onScope={again || !groups.length ? undefined : change}
          onClose={() => { setDialog(null); setAgain(null); }}
        />
      )}
    </div>
  );
}

function PasteEmails({ c, update, onClose }: ViewProps & { onClose: () => void }) {
  const ui = useUi();
  const [raw, setRaw] = useState("");
  const p = useMemo(() => mail.parseEmails(c, raw), [c, raw]);
  const odd = p.rows.filter((r) => !mail.validEmail(r.email) || mail.suggest(r.email)).length;
  const go = () => {
    update((d) => p.rows.forEach((r) => mail.setEmail(d, r.id, r.email)));
    ui.toast(`Đã lưu email của ${p.rows.length} người.`);
    onClose();
  };
  return (
    <Modal wide title="Dán email từ Excel" onClose={onClose} footer={<><button className="quiet" onClick={onClose}>Huỷ</button><button className="primary" disabled={!p.rows.length} onClick={go}>Lưu {p.rows.length || ""} email</button></>}>
      <div className="stack">
        <Field label="Chép các cột trong Excel hoặc Google Trang tính rồi dán vào đây" hint="Mỗi dòng cần email và mã sinh viên (hoặc họ tên), thứ tự cột tuỳ ý. Một người có nhiều dòng thì lấy dòng cuối.">
          <textarea autoFocus rows={8} aria-label="Danh sách email" value={raw} placeholder={"30201234567\tten.sinhvien@gmail.com"} onChange={(e) => setRaw(e.target.value)} />
        </Field>
        {p.rows.length > 0 && <div className="note ok">Nhận ra email của {p.rows.length} người{p.replaced > 0 && `, trong đó ${p.replaced} người đang có email khác và sẽ được thay`}.{odd > 0 && ` ${odd} email cần xem lại, được đánh dấu trong danh sách sau khi lưu.`}</div>}
        {p.skipped.length > 0 && <div className="note">Bỏ qua {p.skipped.length} dòng:<ul>{p.skipped.slice(0, 8).map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
      </div>
    </Modal>
  );
}

/** Trên 15 MB thì Gmail dễ từ chối vì file đính kèm phình thêm khoảng một phần ba khi gửi. */
const MAX_FILES = 15 * 1024 * 1024;
const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${fmt(n / 1024 / 1024, 1)} MB`);

const OWN = "mau-thu";
function ownTemplates(): mail.MailTemplate[] {
  try {
    const x = JSON.parse(localStorage.getItem(OWN) ?? "[]");
    return Array.isArray(x) ? x.filter((t) => t && [t.name, t.subject, t.body].every((v) => typeof v === "string")) : [];
  } catch {
    return [];
  }
}

const LABEL = { wait: "Chưa gửi", sent: "Đã gửi", failed: "Chưa gửi được", unsure: "Chưa rõ" } as const;
const TAG = { wait: "tag", sent: "tag ok", failed: "tag absent", unsure: "tag warn" } as const;

interface ComposeProps {
  c: ClassRoom;
  note: Update;
  to: Student[];
  /** Nhóm được chọn nhưng chưa có nhóm trưởng. */
  without: string[];
  scope: Scope;
  onScope?: (s: Scope) => void;
  /** Mã đợt thư cũ đang được gửi tiếp. */
  again?: string;
  onClose: () => void;
}
function ComposeDialog({ c, note, to, without, scope, onScope, again, onClose }: ComposeProps) {
  const ui = useUi();
  const cloud = useCloud();
  const [lecturer, setLecturer] = useState("");
  const [own, setOwn] = useState(ownTemplates);
  const [d, setD] = useState<Draft>(() => drafts.get(c.id) ?? { subject: `[${c.code || c.name}] `, body: "", template: "", files: [] });
  const [saveAs, setSaveAs] = useState<string | null>(null);
  const [step, setStep] = useState<"write" | "preview" | "send">("write");
  const [at, setAt] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const [testing, setTesting] = useState(false);
  const [record, setRecord] = useState<MailRecord | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const stop = useRef(false);
  const list = useRef<mail.Ready[]>([]);
  const body = useRef<HTMLTextAreaElement>(null);
  const subject = useRef<HTMLInputElement>(null);
  const focus = useRef<"body" | "subject">("body");
  useEffect(() => void api.loadProfile().then((p) => setLecturer(p.lecturer), () => {}), []);

  const set = (x: Partial<Draft>) => {
    const next = { ...d, ...x };
    setD(next);
    drafts.set(c.id, next);
  };
  const all = [...mail.templates(c, lecturer), ...own];
  const isOwn = own.some((t) => t.name === d.template);
  const choose = async (name: string) => {
    const now = all.find((t) => t.name === d.template);
    const t = all.find((x) => x.name === name);
    const typed = d.body.trim() && d.body !== now?.body;
    if (typed && !(await ui.ask({ title: "Thay nội dung đang soạn?", text: "Tiêu đề và nội dung bạn đã sửa sẽ được thay bằng mẫu.", ok: "Thay bằng mẫu" }))) return;
    if (t) set({ template: name, subject: t.subject, body: t.body });
    else set({ template: "" });
  };
  const keepTemplate = () => {
    const name = saveAs!.trim();
    if (!name) return;
    if (mail.templates(c, "").some((t) => t.name === name)) return ui.toast("Tên này trùng với mẫu có sẵn. Hãy đặt tên khác.", true);
    const next = [...own.filter((t) => t.name !== name), { name, subject: d.subject, body: d.body }];
    localStorage.setItem(OWN, JSON.stringify(next));
    setOwn(next);
    set({ template: name });
    setSaveAs(null);
    ui.toast(`Đã lưu mẫu “${name}” trên máy này.`);
  };
  const dropTemplate = () => {
    const next = own.filter((t) => t.name !== d.template);
    localStorage.setItem(OWN, JSON.stringify(next));
    setOwn(next);
    set({ template: "" });
  };
  const insert = (slot: string) => {
    const key = focus.current;
    const el = key === "body" ? body.current! : subject.current!;
    const text = d[key];
    const [a, b] = [el.selectionStart ?? text.length, el.selectionEnd ?? text.length];
    const put = `{${slot}}`;
    set({ [key]: text.slice(0, a) + put + text.slice(b) });
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(a + put.length, a + put.length);
    });
  };
  const addFiles = (files: File[]) => {
    const next = [...d.files.filter((f) => !files.some((x) => x.name === f.name)), ...files];
    const total = next.reduce((t, f) => t + f.size, 0);
    if (total > MAX_FILES) return ui.toast(`Tổng file đính kèm là ${size(total)}, tối đa ${size(MAX_FILES)}. File lớn nên đưa lên Google Drive rồi dán liên kết vào thư.`, true);
    set({ files: next });
  };

  const ready = useMemo(() => mail.compose(c, to, d), [c, to, d]);
  const noEmail = to.filter((s) => !mail.reachable(s));
  const problem = mail.draftProblem(c, d);
  const allow = async () => {
    setWaiting(true);
    try {
      await cloud.allowMail();
    } catch (e) {
      ui.toast(api.message(e), true);
    } finally {
      setWaiting(false);
    }
  };
  const permission = !cloud.available ? (
    <div className="note">Bản cài này chưa có phần đăng nhập Google nên chưa gửi được thư.</div>
  ) : waiting ? (
    <div className="note row">
      <span className="grow">Đang chờ bạn làm xong trong trình duyệt…{api.android && " Xong thì bấm “Quay lại ứng dụng” trên trang đó."}</span>
      <button onClick={() => void api.google.cancel()}>Huỷ</button>
    </div>
  ) : !cloud.mail && (
    <div className="note row">
      <span className="grow">{cloud.email ? <>Cần cho phép ứng dụng gửi thư từ <b>{cloud.email}</b>.</> : "Cần đăng nhập Google để gửi thư từ Gmail của bạn. Lớp học cũng được lưu lên Google Drive của bạn."} Chỉ làm một lần. Ứng dụng chỉ gửi được thư, không đọc được hộp thư.</span>
      <button className="primary" onClick={allow}>{cloud.email ? "Cho phép gửi thư" : "Đăng nhập bằng Google"}</button>
    </div>
  );

  const test = async () => {
    setTesting(true);
    try {
      const r = ready[at];
      await api.mail.files(d.files);
      const o = await api.mail.send({ name: "", email: cloud.email!, subject: `[Thử] ${r.subject}`, body: r.body, html: mailHtml(r.body, c) });
      if (o.sent) ui.toast(`Đã gửi thư thử tới ${cloud.email}.`);
      else ui.toast(o.error, true);
    } catch (e) {
      ui.toast(api.message(e), true);
    } finally {
      setTesting(false);
    }
  };

  /** Gửi lần lượt. Trạng thái từng người được lưu ngay, nên tắt ứng dụng giữa chừng vẫn biết ai đã nhận. */
  const run = async (first: MailRecord, ids: string[]) => {
    let rec = first;
    const save = (x: MailRecord) => {
      rec = x;
      setRecord(x);
      note((c2) => mail.putMail(c2, x));
    };
    const mark = (id: string, state: MailRecord["to"][0]["state"], err?: string) =>
      save({ ...rec, to: rec.to.map((t) => (t.id === id ? { id: t.id, email: t.email, values: t.values, state, ...(err && { error: err }) } : t)) });
    stop.current = false;
    setError("");
    setRunning(true);
    setStep("send");
    save(rec);
    try {
      await api.mail.files(d.files);
      for (const r of list.current) {
        if (!ids.includes(r.student.id)) continue;
        if (stop.current) break;
        mark(r.student.id, "unsure");
        const o = await api.mail.send({ name: mail.fullName(r.student), email: r.email, subject: r.subject, body: r.body, html: mailHtml(r.body, c) });
        mark(r.student.id, o.sent ? "sent" : o.unsure ? "unsure" : o.stop ? "wait" : "failed", o.sent ? undefined : o.error);
        if (o.stop) {
          setError(o.error);
          break;
        }
        await new Promise((done) => setTimeout(done, 250));
      }
    } catch (e) {
      setError(api.message(e));
    } finally {
      await api.mail.files([]).catch(() => {});
      setRunning(false);
      if (rec.to.every((t) => t.state === "sent")) drafts.delete(c.id);
    }
  };
  const send = () => {
    list.current = ready;
    const rec: MailRecord = {
      id: newId(), at: new Date().toISOString(), from: cloud.email!, subject: d.subject.trim(), body: d.body, files: d.files.map((f) => f.name),
      to: ready.map((r) => ({ id: r.student.id, email: r.email, state: "wait", values: r.values })),
    };
    if (again) note((x) => mail.takeOver(x, again, rec.to.map((t) => t.id)));
    void run(rec, rec.to.map((t) => t.id));
  };
  const close = () => {
    if (waiting) void api.google.cancel();
    if (running) {
      stop.current = true;
      ui.toast("Đang dừng sau thư hiện tại.");
    } else onClose();
  };

  if (step === "send" && record) {
    const sent = record.to.filter((t) => t.state === "sent").length;
    const rest = record.to.filter((t) => t.state === "wait" || t.state === "failed");
    const unsure = running ? [] : record.to.filter((t) => t.state === "unsure");
    const name = (id: string) => list.current.find((r) => r.student.id === id)!.student;
    return (
      <Modal
        wide title={running ? "Đang gửi thư" : sent === record.to.length ? "Đã gửi xong" : record.to.some((t) => t.state === "wait") ? "Đã dừng gửi" : `Gửi xong, ${record.to.length - sent} người chưa nhận được`} onClose={close}
        footer={running ? <button onClick={close}>Dừng gửi</button> : <><button className="quiet" onClick={onClose}>Đóng</button>{rest.length > 0 && <button className="primary" onClick={() => void run(record, rest.map((t) => t.id))}>Gửi tiếp cho {rest.length} người</button>}</>}
      >
        <div className="stack">
          <p role="status">Đã gửi <b>{sent}</b> trong {record.to.length} thư.{running && " Giữ ứng dụng mở cho đến khi xong."}</p>
          <progress max={record.to.length} value={sent} />
          {error && <div className="note bad">{error}</div>}
          {!running && (waiting ? permission : /đăng nhập lại|Cho phép gửi thư/.test(error) && <button className="primary" onClick={allow}>Đăng nhập lại và cho phép gửi thư</button>)}
          {unsure.length > 0 && <div className="note">Mạng bị ngắt khi đang gửi cho {people(unsure.map((t) => name(t.id)))}. Hãy xem mục “Đã gửi” trong Gmail trước khi gửi lại, để người nhận không bị hai thư.</div>}
          <ul className="plainlist sendlist">
            {record.to.map((t) => (
              <li className="row" key={t.id}>
                <span className="grow">{mail.fullName(name(t.id))} <small>{t.email}</small>{t.error && t.state === "failed" && <small className="badtext"> {t.error}</small>}</span>
                {!running && t.state === "unsure" && <button className="link" onClick={() => void run(record, [t.id])}>Gửi lại</button>}
                <span className={TAG[t.state]}>{running && t.state === "unsure" ? "Đang gửi…" : LABEL[t.state]}</span>
              </li>
            ))}
          </ul>
          {!running && sent > 0 && <p className="dim">Nếu địa chỉ không tồn tại, Gmail báo lại trong hộp thư của bạn. Ứng dụng không đọc được báo lỗi đó.</p>}
        </div>
      </Modal>
    );
  }

  if (step === "preview" && ready.length) {
    const i = Math.min(at, ready.length - 1);
    const r = ready[i];
    const gaps = ready.filter((x) => x.blank.length);
    return (
      <Modal
        wide title="Xem trước khi gửi" onClose={close}
        footer={
          <>
            <button disabled={!cloud.mail || testing} onClick={test}>{testing ? "Đang gửi thử…" : "Gửi thử cho tôi"}</button>
            <span className="grow" />
            <button className="quiet" onClick={() => setStep("write")}>Quay lại sửa</button>
            <button className="primary" disabled={!cloud.mail || testing || !!problem} onClick={send}>Gửi {ready.length} thư</button>
          </>
        }
      >
        <div className="stack">
          {permission}
          {gaps.length > 0 && <div className="note">Còn thiếu dữ liệu của {gaps.length} người: {names(gaps.map((x) => ({ name: `${mail.fullName(x.student)} (${x.blank.join(", ").toLowerCase()})` })), 5)}.</div>}
          <div className="row">
            <button aria-label="Thư trước" disabled={!i} onClick={() => setAt(i - 1)}>‹</button>
            <span className="grow center">Thư <b>{i + 1}</b> trong {ready.length}</span>
            <button aria-label="Thư sau" disabled={i === ready.length - 1} onClick={() => setAt(i + 1)}>›</button>
          </div>
          <Letter c={c} to={`${mail.fullName(r.student)}, ${r.email}`} subject={r.subject} body={r.body} files={d.files.map((f) => f.name)} />
          <p className="dim">{cloud.email && `Gửi từ ${cloud.email}. `}Mỗi người nhận một thư riêng. Thư đã gửi thì không thu hồi được.</p>
        </div>
      </Modal>
    );
  }

  const groupName = (s: Student) => groupsOf(c).find((g) => g.id === s.group)?.name;
  const shown = to.filter(mail.reachable);
  return (
    <Modal
      wide title="Soạn thư" onClose={close}
      footer={
        <>
          <span className="grow dim">{problem ?? "Mỗi người nhận một thư riêng"}</span>
          <button className="quiet" onClick={close}>Huỷ</button>
          <button className="primary" disabled={!!problem || !ready.length} onClick={() => { setAt(0); setStep("preview"); }}>Xem trước {ready.length || ""} thư</button>
        </>
      }
    >
      <div className="stack compose">
        {permission}
        {cloud.mail && <div className="line"><span>Gửi từ</span><div><b>{cloud.email}</b> <small>Muốn đổi, đăng xuất ở nút tài khoản cuối cột danh sách lớp.</small></div></div>}
        <div className="line">
          <span>Người nhận</span>
          <div>
            {onScope && <ScopeSwitch scope={scope} onChange={onScope} />}{" "}
            {shown.slice(0, 8).map((s) => <span className="tag ok" key={s.id}>{scope === "leaders" && !again ? `${groupName(s)}: ${mail.fullName(s)}` : mail.fullName(s)}</span>)}
            {shown.length > 8 && <span className="dim"> và {shown.length - 8} người nữa</span>}
            {!shown.length && <span className="dim">Chưa có ai</span>}
            {noEmail.length > 0 && <small className="badtext">Không gửi được cho {people(noEmail)} vì chưa có email đúng.</small>}
            {without.length > 0 && <small className="badtext">{without.join(", ")} chưa có nhóm trưởng nên không nhận thư này.</small>}
          </div>
        </div>
        <div className="line">
          <span>Mẫu thư</span>
          <div className="row">
            <select className="grow" aria-label="Mẫu thư" value={d.template} onChange={(e) => void choose(e.target.value)}>
              <option value="">Tự viết</option>
              {all.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
            </select>
            {isOwn && <button className="remove" onClick={dropTemplate}>Xoá mẫu</button>}
            <button disabled={!d.body.trim()} onClick={() => setSaveAs(isOwn ? d.template : "")}>Lưu thành mẫu</button>
          </div>
        </div>
        {saveAs !== null && (
          <div className="line">
            <span>Tên mẫu</span>
            <div className="row">
              <input className="grow" autoFocus aria-label="Tên mẫu" value={saveAs} onChange={(e) => setSaveAs(e.target.value)} onKeyDown={(e) => e.key === "Enter" && keepTemplate()} />
              <button className="quiet" onClick={() => setSaveAs(null)}>Huỷ</button>
              <button className="primary" disabled={!saveAs.trim()} onClick={keepTemplate}>Lưu mẫu</button>
            </div>
          </div>
        )}
        <div className="line"><span>Tiêu đề</span><div><input ref={subject} aria-label="Tiêu đề" value={d.subject} onFocus={() => (focus.current = "subject")} onChange={(e) => set({ subject: e.target.value })} /></div></div>
        <div className="line">
          <span>Chèn</span>
          <div>
            {mail.FIELDS.map((f) => <button key={f} onClick={() => insert(f)}>{f}</button>)}
            <select aria-label="Chèn điểm" value="" onChange={(e) => e.target.value && insert(e.target.value)}>
              <option value="">Điểm…</option>
              {mail.scoreFields(c).map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
          </div>
        </div>
        <textarea ref={body} rows={10} aria-label="Nội dung" value={d.body} placeholder={"Nội dung thư. Các nút ở hàng “Chèn” tự điền thông tin riêng của từng người.\nDòng VIẾT HOA thành tiêu đề mục, dòng bắt đầu bằng dấu - thành danh sách."} onFocus={() => (focus.current = "body")} onChange={(e) => set({ body: e.target.value })} />
        <div className="attach">
          <label className="filebtn"><UploadIcon />Đính kèm file…<input type="file" multiple onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; if (f.length) addFiles(f); }} /></label>
          {d.files.map((f) => <span className="tag" key={f.name}>{f.name} ({size(f.size)}) <button className="link" aria-label={`Bỏ ${f.name}`} onClick={() => set({ files: d.files.filter((x) => x !== f) })}>✕</button></span>)}
        </div>
      </div>
    </Modal>
  );
}

/** Hiện thư đúng như người nhận thấy: đặt trong shadow DOM để kiểu dáng của ứng dụng không lẫn vào. mailHtml đã mã hoá mọi chữ. */
function Rendered({ html }: { html: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = host.current!.shadowRoot ?? host.current!.attachShadow({ mode: "open" });
    root.innerHTML = html;
  }, [html]);
  // Chặn bấm liên kết để không rời khỏi ứng dụng.
  return <div className="text" ref={host} onClick={(e) => e.preventDefault()} />;
}

const Letter = (p: { c: ClassRoom; to: string; subject: string; body: string; files: string[] }) => (
  <div className="card letter">
    <p><span className="dim">Tới:</span> {p.to}</p>
    <p><span className="dim">Tiêu đề:</span> <b>{p.subject}</b></p>
    <Rendered html={mailHtml(p.body, p.c)} />
    {p.files.length > 0 && <p className="dim">Đính kèm: {p.files.join(", ")}</p>}
  </div>
);

/** Thư đã gửi: mở một đợt để xem nội dung từng người đã nhận. */
function LogDialog({ c, onClose, onAgain }: { c: ClassRoom; onClose: () => void; onAgain: (m: MailRecord, people: string[]) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [who, setWho] = useState("");
  const m = c.mails?.find((x) => x.id === open);
  const name = (id: string) => {
    const s = c.students.find((x) => x.id === id);
    return s ? mail.fullName(s) : id;
  };
  if (m) {
    const t = m.to.find((x) => x.id === who) ?? m.to[0];
    const studying = (x: { id: string }) => c.students.some((s) => s.id === x.id && s.status === "active");
    const rest = m.to.filter((x) => (x.state === "wait" || x.state === "failed") && studying(x));
    const unsure = m.to.filter((x) => x.state === "unsure" && studying(x));
    return (
      <Modal
        wide title={mail.titleOf(m)} onClose={onClose}
        footer={
          <>
            <button className="quiet" onClick={() => setOpen(null)}>Quay lại</button>
            {unsure.length > 0 && <button onClick={() => onAgain(m, unsure.map((x) => x.id))}>Soạn lại cho {unsure.length} người chưa rõ…</button>}
            {rest.length > 0 && <button className="primary" onClick={() => onAgain(m, rest.map((x) => x.id))}>Soạn tiếp cho {rest.length} người chưa nhận…</button>}
          </>
        }
      >
        <div className="stack">
          <p className="dim">Gửi từ {m.from} lúc {time(m.at)}.</p>
          {unsure.length > 0 && <div className="note">Chưa rõ thư đã tới {names(unsure.map((x) => ({ name: name(x.id) })))} hay chưa. Hãy xem mục “Đã gửi” trong Gmail trước khi gửi lại.</div>}
          <div className="tablebox sentto">
            <ul className="plainlist sendlist">
              {m.to.map((x) => (
                <li className="row" key={x.id}>
                  <button className={"link grow" + (x === t ? " on" : "")} aria-pressed={x === t} onClick={() => setWho(x.id)}>{name(x.id)} <small>{x.email}</small></button>
                  <span className={TAG[x.state]}>{LABEL[x.state]}</span>
                </li>
              ))}
            </ul>
          </div>
          <Letter c={c} to={`${name(t.id)}, ${t.email}`} subject={mail.fill(m.subject, t.values)} body={mail.fill(m.body, t.values)} files={m.files} />
        </div>
      </Modal>
    );
  }
  const all = [...(c.mails ?? [])].sort((a, b) => (a.at < b.at ? 1 : -1));
  return (
    <Modal wide title="Thư đã gửi" onClose={onClose}>
      <div className="stack">
        {all.map((x) => {
          const sent = x.to.filter((t) => t.state === "sent").length;
          return (
            <button className="card mailrow" key={x.id} onClick={() => { setOpen(x.id); setWho(""); }}>
              <span className="row"><b className="grow">{mail.titleOf(x)}</b><small>{time(x.at)}</small></span>
              <small>{sent === x.to.length ? `${sent} người đã nhận thư` : `Đã gửi ${sent} trong ${x.to.length} người`}: {names(x.to.map((t) => ({ name: name(t.id) })))}</small>
            </button>
          );
        })}
        {!all.length && <p className="dim">Chưa gửi thư nào.</p>}
        <p className="dim">Người dạy chung lớp cũng xem được danh sách này.</p>
      </div>
    </Modal>
  );
}
