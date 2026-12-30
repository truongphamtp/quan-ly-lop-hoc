import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { android } from "../api";
import { groupsOf, type Order } from "../core/groups";
import type { ClassRoom, Student } from "../core/types";
import { fmt, parseNum } from "../core/util";

/** Android không nhận ra đuôi .qll và làm mờ file không quen, nên cho chọn mọi file rồi kiểm tra nội dung. */
export const accept = (types: string) => (android ? undefined : types);
/** Cách xếp danh sách sinh viên, dùng chung cho điểm danh và bảng điểm, nhớ cho lần mở sau. */
export function useOrder(c: ClassRoom) {
  const [order, set] = useState<Order>(() => (localStorage.getItem("sap-xep") === "nhom" ? "nhom" : "stt"));
  const groups = groupsOf(c);
  const names = new Map(groups.map((g) => [g.id, g.name]));
  const picker = groups.length > 0 && (
    <select aria-label="Sắp xếp danh sách" value={order} onChange={(e) => { set(e.target.value as Order); localStorage.setItem("sap-xep", e.target.value); }}>
      <option value="stt">Xếp theo STT</option>
      <option value="nhom">Xếp theo nhóm</option>
    </select>
  );
  return { order: groups.length ? order : "stt" as Order, picker, grouped: groups.length > 0, groupName: (s: Student) => names.get(s.group ?? "") ?? "" };
}
/** Đánh dấu người đầu mỗi nhóm để kẻ vạch ngăn. */
export const groupStart = (order: Order, now: Student, before?: Student) => (order === "nhom" && before && before.group !== now.group ? "first" : undefined);

/** Điện thoại không kéo thả được. */
const dropText = (t: ReactNode) => (android && typeof t === "string" ? t.replace(/^Kéo (.*?) vào đây, hoặc bấm để chọn/, "Bấm để chọn $1") : t);

export function Modal(p: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(p.onClose);
  close.current = p.onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (!box.current?.contains(document.activeElement)) box.current?.focus();
    const key = (e: globalThis.KeyboardEvent) => {
      const all = document.querySelectorAll(".modal");
      if (e.key === "Escape" && all[all.length - 1] === box.current) close.current();
    };
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
      before?.focus?.();
    };
  }, []);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && p.onClose()}>
      <div className={"modal" + (p.wide ? " wide" : "")} role="dialog" aria-modal="true" aria-label={p.title} tabIndex={-1} ref={box}>
        <header>
          <h2>{p.title}</h2>
          <button className="icon" aria-label="Đóng" onClick={p.onClose}>✕</button>
        </header>
        <div className="body">{p.children}</div>
        {p.footer && <footer className="row">{p.footer}</footer>}
      </div>
    </div>
  );
}

interface AskOptions {
  title: string;
  text: ReactNode;
  ok: string;
  /** Chữ trên nút từ chối, mặc định là “Không”. */
  cancel?: string;
  danger?: boolean;
}
interface Ui {
  ask: (o: AskOptions) => Promise<boolean>;
  toast: (text: string, error?: boolean) => void;
}
const UiContext = createContext<Ui>(null!);
export const useUi = () => useContext(UiContext);

/** Hộp xác nhận và thông báo ngắn dùng chung (WebKit của ứng dụng không có confirm/alert). */
export function UiProvider({ children }: { children: ReactNode }) {
  const [q, setQ] = useState<(AskOptions & { done: (v: boolean) => void }) | null>(null);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const timer = useRef(0);
  const [ui] = useState<Ui>(() => ({
    ask: (o) => new Promise((done) => setQ({ ...o, done })),
    toast: (text, error = false) => {
      clearTimeout(timer.current);
      setNote({ text, error });
      timer.current = window.setTimeout(() => setNote(null), error ? 8000 : 3500);
    },
  }));
  const answer = (v: boolean) => {
    q?.done(v);
    setQ(null);
  };
  return (
    <UiContext.Provider value={ui}>
      {children}
      {q && (
        <Modal
          title={q.title}
          onClose={() => answer(false)}
          footer={
            <>
              <button className="quiet" onClick={() => answer(false)}>{q.cancel ?? "Không"}</button>
              <button autoFocus className={q.danger ? "danger" : "primary"} onClick={() => answer(true)}>{q.ok}</button>
            </>
          }
        >
          {q.text}
        </Modal>
      )}
      <div role="status" aria-live="polite">
        {note && <div className={"toast" + (note.error ? " error" : "")}>{note.text}</div>}
      </div>
    </UiContext.Provider>
  );
}

/** Ô nhập số: nhận dấu phẩy hoặc chấm, chỉ ghi khi giá trị hợp lệ. */
export function NumInput(p: {
  value: number | null;
  onChange: (v: number | null) => void;
  max?: number;
  min?: number;
  allowEmpty?: boolean;
  label: string;
  disabled?: boolean;
  className?: string;
  cell?: string;
  /** Nhận cả “80%”. */
  percent?: boolean;
  onPasteText?: (text: string) => void;
}) {
  const ui = useUi();
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? fmt(p.value, 4);
  const n = parseNum(p.percent ? shown.replace("%", "") : shown);
  const range = `Nhập số${p.min !== undefined ? ` từ ${fmt(p.min)}` : ""}${p.max !== undefined ? ` đến ${fmt(p.max)}` : ""}`;
  const bad = n === null ? !p.allowEmpty : isNaN(n) || (p.max !== undefined && n > p.max) || (p.min !== undefined && n < p.min);
  const commit = () => {
    if (draft === null) return;
    if (bad) ui.toast(`${p.label}: không nhận “${draft}”. ${range}.`, true);
    else if (n !== p.value) p.onChange(n);
    setDraft(null);
  };
  return (
    <input
      className={"num " + (p.className ?? "") + (bad ? " bad" : "")}
      inputMode="decimal"
      aria-label={p.label}
      aria-invalid={bad}
      title={bad ? range : undefined}
      data-cell={p.cell}
      disabled={p.disabled}
      value={shown}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onPaste={(e) => {
        const t = e.clipboardData.getData("text");
        if (p.onPasteText && /[\n\t]/.test(t.trim())) {
          e.preventDefault();
          setDraft(null);
          p.onPasteText(t);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && draft !== null) {
          e.stopPropagation();
          setDraft(null);
        }
        if (e.key === "Enter" && !p.cell) commit();
      }}
    />
  );
}

/** Enter, mũi tên lên xuống chuyển giữa các ô nhập có data-cell="hàng:cột". */
export const cellKeys = (table: RefObject<HTMLTableElement | null>, rows: number) => (e: KeyboardEvent<HTMLTableElement>) => {
  const from = e.target as HTMLElement;
  const cell = from.dataset.cell;
  if (!cell || !["Enter", "ArrowDown", "ArrowUp"].includes(e.key)) return;
  e.preventDefault();
  const [r, k] = cell.split(":").map(Number);
  const next = r + (e.key === "ArrowUp" || (e.key === "Enter" && e.shiftKey) ? -1 : 1);
  if (next < 0 || next >= rows) from.blur();
  else table.current?.querySelector<HTMLInputElement>(`[data-cell="${next}:${k}"]`)?.focus();
};

/** Mũi tên lên: mọi nút và khung có biểu tượng này đều để chọn file đưa vào ứng dụng. */
export const UploadIcon = () => (
  <svg className="up" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 10.5V2.5M4.8 5.5 8 2.3l3.2 3.2M2.5 10.5v3h11v-3" />
  </svg>
);

export function FileDrop(p: { onFiles: (f: File[]) => void; multiple?: boolean; children: ReactNode; accept?: string }) {
  const [over, setOver] = useState(false);
  return (
    <label
      className={"drop" + (over ? " over" : "")}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const f = Array.from(e.dataTransfer.files);
        if (f.length) p.onFiles(p.multiple ? f : f.slice(0, 1));
      }}
    >
      <input
        type="file"
        accept={accept(p.accept ?? ".xls,.xlsx")}
        multiple={p.multiple}
        onChange={(e) => {
          const f = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (f.length) p.onFiles(f);
        }}
      />
      <UploadIcon />{dropText(p.children)}
    </label>
  );
}

export const Field = (p: { label: string; hint?: string; children: ReactNode }) => (
  <label className="field">
    <span>{p.label}</span>
    {p.children}
    {p.hint && <small>{p.hint}</small>}
  </label>
);

/** Ô chữ: ghi sau khi ngừng gõ một chút hoặc khi rời ô, để “Hoàn tác” không lùi từng ký tự. */
export function TextInput({ value, onChange, label, ...rest }: { value: string; onChange: (v: string) => void; label: string; placeholder?: string; className?: string; style?: CSSProperties; list?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const latest = useRef({ draft, value, onChange });
  latest.current = { draft, value, onChange };
  const commit = () => {
    const { draft: d, value: v, onChange: f } = latest.current;
    if (d === null) return;
    if (d !== v) f(d);
    setDraft(null);
  };
  useEffect(() => {
    if (draft === null) return;
    const t = setTimeout(() => {
      const { value: v, onChange: f } = latest.current;
      if (draft !== v) f(draft);
    }, 500);
    return () => clearTimeout(t);
  }, [draft]);
  return <input {...rest} aria-label={label} value={draft ?? value} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />;
}
