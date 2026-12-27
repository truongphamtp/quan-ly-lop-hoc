import { useCallback, useEffect, useRef, useState } from "react";
import { produce } from "immer";
import * as api from "../api";
import { isClassRoom } from "../core/classroom";
import type { ClassRoom } from "../core/types";
import { newId } from "../core/util";
import { AttendanceView } from "./Attendance";
import { ExportView } from "./Export";
import { GradesView } from "./Grades";
import { FileDrop, Modal, UiProvider, useUi } from "./kit";
import { NewClassDialog } from "./NewClass";
import { SettingsView } from "./Settings";
import { StudentsView } from "./Students";

export type Update = (recipe: (draft: ClassRoom) => void) => void;
export interface ViewProps {
  c: ClassRoom;
  update: Update;
}

const TABS = [
  ["attendance", "Điểm danh"],
  ["grades", "Bảng điểm"],
  ["students", "Sinh viên"],
  ["export", "Xuất điểm"],
  ["settings", "Quy định & cài đặt"],
] as const;
type Tab = (typeof TABS)[number][0];

/** Lưu ngay mỗi thay đổi; trong lúc đang ghi thì chỉ giữ lại bản mới nhất của từng lớp. */
function useSaver() {
  const pending = useRef(new Map<string, ClassRoom>());
  const busy = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const flush = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      while (pending.current.size) {
        const [id, c] = [...pending.current][0];
        await api.saveClass(c);
        if (pending.current.get(id) === c) pending.current.delete(id);
      }
      setError(null);
    } catch (e) {
      setError(api.message(e));
    } finally {
      busy.current = false;
    }
  }, []);
  const save = useCallback((c: ClassRoom) => {
    pending.current.set(c.id, c);
    void flush();
  }, [flush]);
  const forget = useCallback((id: string) => void pending.current.delete(id), []);
  return { save, retry: flush, forget, error };
}

function Shell() {
  const ui = useUi();
  const [classes, setClasses] = useState<ClassRoom[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [currentId, setCurrentId] = useState("");
  const [tab, setTab] = useState<Tab>("attendance");
  const [dialog, setDialog] = useState<"new" | "import" | null>(null);
  const [past, setPast] = useState<ClassRoom[]>([]);
  const saver = useSaver();

  useEffect(() => {
    api.loadClasses().then(
      (texts) => {
        const ok: ClassRoom[] = [];
        for (const t of texts) {
          try {
            const x: unknown = JSON.parse(t);
            if (isClassRoom(x)) ok.push(x);
          } catch { /* đếm bên dưới */ }
        }
        if (ok.length < texts.length)
          setLoadError(`${texts.length - ok.length} file dữ liệu bị hỏng và không mở được. File gốc vẫn còn trong thư mục dữ liệu.`);
        ok.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
        setClasses(ok);
        setCurrentId(ok[0]?.id ?? "");
      },
      (e) => {
        setLoadError(api.message(e));
        setClasses([]);
      },
    );
  }, []);

  if (!classes) return null;
  const c = classes.find((x) => x.id === currentId);

  const put = (next: ClassRoom) => {
    setClasses((all) => all!.map((x) => (x.id === next.id ? next : x)));
    saver.save(next);
  };
  const update: Update = (recipe) => {
    if (!c) return;
    const next = produce(c, (d) => void recipe(d));
    if (next === c) return;
    setPast((p) => [...p.slice(-49), c]);
    put(next);
  };
  const open = (id: string) => {
    setCurrentId(id);
    setPast([]);
  };
  const add = (n: ClassRoom) => {
    setClasses([n, ...classes]);
    saver.save(n);
    open(n.id);
    setTab("attendance");
    setDialog(null);
  };
  const remove = async () => {
    if (!c) return;
    const ok = await ui.ask({
      title: "Xoá lớp?",
      text: `Lớp “${c.name}” cùng điểm danh và điểm sẽ biến mất khỏi ứng dụng.`,
      ok: "Xoá lớp",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.deleteClass(c.id);
      saver.forget(c.id);
      const rest = classes.filter((x) => x.id !== c.id);
      setClasses(rest);
      open(rest[0]?.id ?? "");
    } catch (e) {
      ui.toast(api.message(e), true);
    }
  };
  const importBackup = async (f: File) => {
    try {
      const x: unknown = JSON.parse(await f.text());
      if (!isClassRoom(x)) throw 0;
      const taken = classes.some((k) => k.id === x.id);
      add(taken ? { ...x, id: newId(), name: `${x.name} (khôi phục)` } : x);
    } catch {
      ui.toast("Đây không phải file sao lưu của ứng dụng.", true);
    }
  };

  return (
    <div className="app">
      <aside className="side">
        <h2>Lớp học</h2>
        <nav>
          {classes.map((x) => (
            <button key={x.id} className={x.id === currentId ? "on" : ""} onClick={() => open(x.id)}>
              <b>{x.name}</b>
              <small>{[x.code, x.term, `${x.students.filter((s) => s.status === "active").length} SV`].filter(Boolean).join(" · ")}</small>
            </button>
          ))}
        </nav>
        <button className="primary" onClick={() => setDialog("new")}>Tạo lớp mới</button>
        <button onClick={() => setDialog("import")}>Mở bản sao lưu…</button>
      </aside>
      <main className="main">
        {loadError && <div className="note bad">{loadError}</div>}
        {saver.error && (
          <div className="note bad row">
            <span className="grow">Chưa lưu được thay đổi: {saver.error}</span>
            <button onClick={saver.retry}>Thử lại</button>
          </div>
        )}
        {c ? (
          <>
            <div className="top">
              <div className="row">
                <h1 className="grow">{c.name} {c.code && c.code !== c.name && <span className="dim">{c.code}</span>}</h1>
                <button
                  disabled={!past.length}
                  onClick={() => {
                    put(past[past.length - 1]);
                    setPast(past.slice(0, -1));
                  }}
                >
                  Hoàn tác
                </button>
              </div>
              <div className="tabs" role="tablist">
                {TABS.map(([id, label]) => (
                  <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} onClick={() => setTab(id)}>{label}</button>
                ))}
              </div>
            </div>
            {tab === "attendance" && <AttendanceView key={c.id} c={c} update={update} />}
            {tab === "grades" && <GradesView key={c.id} c={c} update={update} />}
            {tab === "students" && <StudentsView key={c.id} c={c} update={update} />}
            {tab === "export" && <ExportView key={c.id} c={c} update={update} />}
            {tab === "settings" && <SettingsView key={c.id} c={c} update={update} onDelete={remove} />}
          </>
        ) : (
          <div className="empty">
            <h1>Chưa có lớp nào</h1>
            <p className="dim">Tải file danh sách từ hệ thống (dạng DiemDanh_….xls) rồi tạo lớp. Ứng dụng sẽ tự lấy sinh viên và lịch học trong file.</p>
            <button className="primary" onClick={() => setDialog("new")}>Tạo lớp đầu tiên</button>
          </div>
        )}
      </main>
      {dialog === "new" && <NewClassDialog classes={classes} onCreate={add} onClose={() => setDialog(null)} />}
      {dialog === "import" && (
        <Modal title="Mở bản sao lưu" onClose={() => setDialog(null)}>
          <FileDrop accept=".json" onFiles={([f]) => importBackup(f)}>Kéo file sao lưu (.json) vào đây, hoặc bấm để chọn</FileDrop>
        </Modal>
      )}
    </div>
  );
}

export const App = () => (
  <UiProvider>
    <Shell />
  </UiProvider>
);
