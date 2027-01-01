import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { produce } from "immer";
import * as api from "../api";
import { fromQll, groupByTerm, moveClass, readClass, sortClasses } from "../core/classroom";
import { termLabel } from "../core/term";
import type { ClassRoom } from "../core/types";
import { newId } from "../core/util";
import { AttendanceView } from "./Attendance";
import { CloudButton, CloudDialog, CloudProvider, ConflictBar, useCloudState } from "./cloud";
import { ExportView } from "./Export";
import { GradesView } from "./Grades";
import { FileDrop, Modal, UiProvider, useUi, UploadIcon } from "./kit";
import { LogbookView } from "./Logbook";
import { hasSyllabus } from "../core/syllabus";
import { SyllabusDialog } from "./Syllabus";
import { MyDtuDialog, type Taken } from "./MyDtu";
import { UploadDialog } from "./Upload";
import { NewClassDialog } from "./NewClass";
import { SettingsView } from "./Settings";
import { EmailView } from "./Email";
import { GroupsView } from "./Groups";
import { StatementView } from "./Statement";
import { StudentsView } from "./Students";
import { useClassDrag } from "./useClassDrag";

export type Update = (recipe: (draft: ClassRoom) => void) => void;
export interface ViewProps {
  c: ClassRoom;
  update: Update;
}

const TABS = [
  ["attendance", "Điểm danh"],
  ["grades", "Bảng điểm"],
  ["students", "Sinh viên"],
  ["groups", "Nhóm"],
  ["email", "Email"],
  ["export", "Xuất điểm"],
  ["logbook", "Sổ đầu bài"],
  ["settings", "Quy định & cài đặt"],
] as const;
type Tab = (typeof TABS)[number][0];

/** Lưu ngay mỗi thay đổi; trong lúc đang ghi thì chỉ giữ lại bản mới nhất của từng lớp. */
function useSaver() {
  const pending = useRef(new Map<string, ClassRoom>());
  const busy = useRef<Promise<void> | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Xong khi mọi thay đổi đã nằm trên máy; ném lỗi nếu không lưu được. */
  const saved = useCallback(async (): Promise<void> => {
    const write = async () => {
      while (pending.current.size) {
        const [id, c] = [...pending.current][0];
        await api.saveClass(c);
        if (pending.current.get(id) === c) pending.current.delete(id);
      }
    };
    while (pending.current.size || busy.current) {
      busy.current ??= write()
        .then(() => setError(null), (e) => {
          setError(api.message(e));
          throw e;
        })
        .finally(() => void (busy.current = null));
      await busy.current;
    }
  }, []);
  const flush = useCallback(() => void saved().catch(() => {}), [saved]);
  const save = useCallback((c: ClassRoom) => {
    pending.current.set(c.id, c);
    flush();
  }, [flush]);
  const forget = useCallback((id: string) => void pending.current.delete(id), []);
  return { save, saved, retry: flush, forget, error };
}

/** Phím Back của Android: đóng hộp thoại, rồi về danh sách lớp, rồi mới thoát ứng dụng. */
function useBack(home: boolean, goHome: () => void) {
  const go = useRef(goHome);
  go.current = goHome;
  useEffect(() => {
    if (!home) history.pushState("lop", "");
  }, [home]);
  useEffect(() => {
    const back = () => {
      if (document.querySelector(".modal")) {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        history.pushState("lop", "");
      } else go.current();
    };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
}

/** Ẩn hoặc hiện cột danh sách lớp trên màn hình rộng, nhớ cho lần mở sau. */
function useSide() {
  const [hidden, setHidden] = useState(() => localStorage.getItem("an-cot-lop") === "1");
  useEffect(() => localStorage.setItem("an-cot-lop", hidden ? "1" : "0"), [hidden]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "b") return;
      e.preventDefault();
      if (!e.repeat && !document.querySelector(".modal")) setHidden((h) => !h);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const label = hidden ? "Hiện cột lớp học" : "Ẩn cột lớp học";
  const button = (
    <button className="icon sidetoggle" aria-label={label} title={`${label} (${/Mac/.test(navigator.platform) ? "⌘B" : "Ctrl+B"})`} onClick={() => setHidden(!hidden)}>
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><rect x="2" y="3" width="14" height="12" rx="2.5" /><path d="M7 3v12" /></svg>
    </button>
  );
  return { hidden, button };
}

/** Thứ tự lớp do người dùng kéo. Lưu riêng trên máy, không ghi vào lớp, nên không đổi thứ tự của người dạy chung. */
function readOrder(): string[] {
  try {
    const x = JSON.parse(localStorage.getItem("thu-tu-lop") ?? "[]");
    return Array.isArray(x) ? x.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/** Lớp hiện khi mở ứng dụng: ưu tiên học kỳ chưa lưu trữ. */
const firstOpen = (all: ClassRoom[]) => all.find((c) => !c.archived)?.id ?? "";

function Shell() {
  const ui = useUi();
  const [stored, setState] = useState<ClassRoom[] | null>(null);
  const [order, setOrder] = useState(readOrder);
  const classes = useMemo(() => stored && sortClasses(stored, order), [stored, order]);
  // Bản mới nhất, dùng khi đồng bộ chạy giữa hai lần vẽ giao diện.
  const latest = useRef<ClassRoom[]>([]);
  const setClasses = useCallback((next: ClassRoom[]) => {
    latest.current = next;
    setState(next);
  }, []);
  const [loadError, setLoadError] = useState("");
  const [currentId, setCurrentId] = useState("");
  const [tab, setTab] = useState<Tab>("attendance");
  /** Mở bảng điểm ở phần chấm theo nhóm, khi đi từ tab Nhóm sang. */
  const [gradeGroups, setGradeGroups] = useState(false);
  /** Nhóm được chọn sẵn khi bấm “Gửi email” ở tab Nhóm. */
  const [mailGroup, setMailGroup] = useState<string>();
  const [dialog, setDialog] = useState<"new" | "import" | "cloud" | "mydtu" | "upload" | "syllabus" | null>(null);
  /** Lớp mà người dùng không muốn được nhắc chọn đề cương. */
  const [quiet, setQuiet] = useState<string[]>(() => (localStorage.getItem("khong-nhac-de-cuong") ?? "").split(" "));
  const [past, setPast] = useState<ClassRoom[]>([]);
  /** File nhập điểm lấy từ MyDTU, chờ mở phần Xuất điểm của lớp. */
  const [forms, setForms] = useState<Taken["forms"]>([]);
  /** Học kỳ đang mở phiếu kê, theo khoá của groupByTerm. */
  const [statement, setStatement] = useState<string | null>(null);
  const [showOld, setShowOld] = useState(false);
  /** Điện thoại hiện hoặc danh sách lớp, hoặc lớp đang mở. Màn hình rộng luôn hiện cả hai. */
  const [home, setHome] = useState(true);
  useBack(home, () => setHome(true));
  const side = useSide();
  const showSide = side.hidden && side.button;
  // Xoay hoặc gập máy từ màn hình rộng: giữ lớp đang mở thay vì nhảy về danh sách. Cùng điều kiện với style.css.
  useEffect(() => {
    const small = window.matchMedia("(max-width: 900px), (max-height: 500px)");
    const change = () => small.matches && setHome(false);
    small.addEventListener("change", change);
    return () => small.removeEventListener("change", change);
  }, []);
  const saver = useSaver();
  const importRef = useRef<(text: string) => void>(() => {});
  const loaded = stored !== null;
  const cloud = useCloudState(
    loaded,
    {
      classes: () => latest.current,
      saved: saver.saved,
      apply: (next) => {
        const known = latest.current.some((x) => x.id === next.id);
        setClasses(known ? latest.current.map((x) => (x.id === next.id ? next : x)) : [next, ...latest.current]);
        // Lùi về bản cũ sẽ xoá mất phần vừa nhận từ người kia, nên không cho hoàn tác qua mốc này.
        if (next.id === currentId) setPast([]);
        if (!currentId && !next.archived) setCurrentId(next.id);
        saver.save(next);
        return saver.saved();
      },
    },
    stored,
  );
  const [nav, setNav] = useState<HTMLElement | null>(null);
  const move = (id: string, target: string, after: boolean) => {
    const next = moveClass(classes ?? [], id, target, after);
    setOrder(next);
    localStorage.setItem("thu-tu-lop", JSON.stringify(next));
  };
  const drag = useClassDrag(nav, (d) => move(d.id, d.target, d.after));

  // Mở file .qll bằng cách bấm đúp trong Finder.
  useEffect(() => {
    if (!loaded) return;
    return api.onOpenedFiles(
      (texts) => texts.forEach((t) => importRef.current(t)),
      (e) => ui.toast(api.message(e), true),
    );
  }, [loaded, ui]);

  useEffect(() => {
    api.loadClasses().then(
      (texts) => {
        const ok: ClassRoom[] = [];
        for (const t of texts) {
          const x = readClass(t);
          if (x) ok.push(x);
        }
        if (ok.length < texts.length)
          setLoadError(`${texts.length - ok.length} file dữ liệu bị hỏng và không mở được. File gốc vẫn còn trong thư mục dữ liệu.`);
        ok.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
        setClasses(ok);
        setCurrentId(firstOpen(sortClasses(ok, readOrder())));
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
    setClasses(latest.current.map((x) => (x.id === next.id ? next : x)));
    saver.save(next);
  };
  const update: Update = (recipe) => {
    if (!c) return;
    const now = latest.current.find((x) => x.id === c.id) ?? c;
    const next = produce(now, (d) => void recipe(d));
    if (next === now) return;
    setPast((p) => [...p.slice(-49), now]);
    put(next);
  };
  /** Ghi việc đã xảy ra ngoài ứng dụng (thư đã gửi), nên “Hoàn tác” không xoá được. */
  const note: Update = (recipe) => {
    if (!c) return;
    const now = latest.current.find((x) => x.id === c.id) ?? c;
    setPast((p) => p.map((x) => produce(x, (d) => void recipe(d))));
    put(produce(now, (d) => void recipe(d)));
  };
  const open = (id: string) => {
    setCurrentId(id);
    setHome(!id);
    setStatement(null);
    setPast([]);
  };
  const add = (n: ClassRoom) => {
    setClasses([n, ...latest.current]);
    saver.save(n);
    open(n.id);
    setTab("attendance");
    setDialog(null);
  };
  const takeMyDtu = (t: Taken) => {
    setClasses([...t.created, ...latest.current]);
    t.created.forEach(saver.save);
    for (const x of t.edits) editClass(x.id, x.edit);
    setForms((f) => [...f, ...t.forms]);
    if (!c && t.created.length) open(t.created[0].id);
    setDialog(null);
    const changed = new Set(t.edits.map((x) => x.id)).size;
    ui.toast([t.created.length && `Đã tạo ${t.created.length} lớp`, changed && `đã cập nhật ${changed} lớp`, t.forms.length && `đã nhận ${t.forms.length} file nhập điểm`].filter(Boolean).join(", ").replace(/^đ/, "Đ") + ".");
  };
  const remove = async () => {
    if (!c) return;
    const ok = await ui.ask({
      title: "Xoá lớp?",
      text: `Lớp “${c.name}” cùng điểm danh và điểm sẽ biến mất khỏi ứng dụng trên máy này.${cloud.email ? " File của lớp trên Google Drive không bị xoá." : ""}`,
      ok: "Xoá lớp",
      danger: true,
    });
    if (!ok) return;
    try {
      await saver.saved();
      await api.deleteClass(c.id);
      saver.forget(c.id);
      const rest = latest.current.filter((x) => x.id !== c.id);
      setClasses(rest);
      if (cloud.email) await cloud.syncer?.hide(c.id, c.name, cloud.email);
      open(firstOpen(sortClasses(rest, order)));
    } catch (e) {
      ui.toast(api.message(e), true);
    }
  };
  const setArchived = async (group: ClassRoom[], archived: boolean) => {
    const name = termLabel(group[0].term) || "chưa đặt học kỳ";
    if (
      archived &&
      !(await ui.ask({
        title: `Lưu trữ học kỳ ${name}?`,
        text: `${group.length} lớp sẽ được chuyển xuống mục “Học kỳ đã lưu trữ”. Dữ liệu giữ nguyên, vẫn mở xem được và khôi phục được bất cứ lúc nào.`,
        ok: "Lưu trữ",
      }))
    )
      return;
    const ids = new Set(group.map((x) => x.id));
    const next = latest.current.map((x) => (ids.has(x.id) ? { ...x, archived } : x));
    setClasses(next);
    next.filter((x) => ids.has(x.id)).forEach(saver.save);
    if (archived && ids.has(currentId)) open(firstOpen(sortClasses(next, order)));
    else setPast([]);
  };
  const importBackup = (text: string) => {
    const found = fromQll(text);
    if (!found) return ui.toast("Đây không phải file sao lưu của ứng dụng.", true);
    const added = found.map((x) => (latest.current.some((k) => k.id === x.id) ? { ...x, id: newId(), name: `${x.name} (khôi phục)` } : x));
    setClasses([...added, ...latest.current]);
    added.forEach(saver.save);
    open(added[0].id);
    setTab("attendance");
    setDialog(null);
    ui.toast(`Đã mở ${added.length} lớp từ bản sao lưu.`);
  };
  importRef.current = importBackup;
  const groups = groupByTerm(classes.filter((x) => !x.archived));
  const oldGroups = groupByTerm(classes.filter((x) => x.archived));
  const classButton = (x: ClassRoom, i: number, all: ClassRoom[]) => (
    <button
      key={x.id}
      data-class={x.id}
      className={(x.id === currentId && !report ? "on" : "") + drag.className(x.id)}
      title={all.length > 1 ? "Kéo để đổi thứ tự" : undefined}
      onClick={() => open(x.id)}
      onKeyDown={(e) => {
        const near = e.altKey && (e.key === "ArrowUp" ? all[i - 1] : e.key === "ArrowDown" ? all[i + 1] : undefined);
        if (!near) return;
        e.preventDefault();
        move(x.id, near.id, e.key === "ArrowDown");
      }}
    >
      <b>{x.name}</b>
      <small>{[x.code !== x.name && x.code, `${x.students.filter((s) => s.status === "active").length} SV`].filter(Boolean).join(" · ")}</small>
    </button>
  );
  const report = statement === null ? undefined : [...groups, ...oldGroups].find((g) => g.key === statement);
  const reportButton = (g: (typeof groups)[number]) => (
    <button className={"report" + (g === report ? " on" : "")} aria-label={`Phiếu kê khối lượng ${termName(g.term)}`} onClick={() => { setStatement(g.key); setHome(false); }}>Phiếu kê khối lượng</button>
  );
  const editClass = (id: string, f: (x: ClassRoom) => void) => {
    const now = latest.current.find((x) => x.id === id);
    if (!now) return;
    const next = produce(now, (d) => void f(d));
    if (next === now) return;
    // Sửa ngoài màn hình lớp nên không nằm trong chuỗi hoàn tác của lớp đang mở.
    setPast([]);
    put(next);
  };
  const termName = (t: string) => t || "Chưa đặt học kỳ";

  return (
    <CloudProvider value={cloud}>
    <div className={"app" + (home ? " home" : "") + (side.hidden ? " noside" : "")}>
      <aside className="side">
        <div className="sidehead row"><h2 className="grow">Lớp học</h2>{side.button}</div>
        <nav ref={setNav} className={drag.dragging ? "moving" : ""}>
          {groups.map((g) => (
            <section key={g.key}>
              <div className="term row">
                <span className="grow">{termName(g.term)}</span>
                <button className="link" aria-label={`Lưu trữ học kỳ ${termName(g.term)}`} onClick={() => setArchived(g.classes, true)}>Lưu trữ</button>
              </div>
              {g.classes.map(classButton)}
              {reportButton(g)}
            </section>
          ))}
          {oldGroups.length > 0 && (
            <button className="fold" aria-expanded={showOld} onClick={() => setShowOld(!showOld)}>{showOld ? "▾" : "▸"} Học kỳ đã lưu trữ ({oldGroups.length})</button>
          )}
          {showOld && oldGroups.map((g) => (
            <section key={g.key}>
              <div className="term row">
                <span className="grow">{termName(g.term)}</span>
                <button className="link" aria-label={`Khôi phục học kỳ ${termName(g.term)}`} onClick={() => setArchived(g.classes, false)}>Khôi phục</button>
              </div>
              {g.classes.map(classButton)}
              {reportButton(g)}
            </section>
          ))}
        </nav>
        <button className="primary" onClick={() => setDialog("new")}>Tạo lớp mới</button>
        {api.mydtu.available && <button onClick={() => setDialog("mydtu")}>Lấy từ MyDTU…</button>}
        <button className="upload" onClick={() => setDialog("import")}><UploadIcon />Mở bản sao lưu…</button>
        <CloudButton onClick={() => setDialog("cloud")} />
      </aside>
      <main className="main">
        {loadError && <div className="note bad">{loadError}</div>}
        {saver.error && (
          <div className="note bad row">
            <span className="grow">Chưa lưu được thay đổi: {saver.error}</span>
            <button onClick={saver.retry}>Thử lại</button>
          </div>
        )}
        {report ? (
          <>
            <div className="top row">{showSide}<button className="back" onClick={() => history.back()}>‹ Lớp</button><h1 className="toptitle">Phiếu kê khối lượng <span className="dim">{termName(report.term)}</span></h1></div>
            <StatementView key={report.key} termKey={report.key} term={report.term} classes={report.classes} edit={editClass} />
          </>
        ) : c ? (
          <>
            <div className="top">
              <div className="row">
                {showSide}
                <button className="back" onClick={() => history.back()}>‹ Lớp</button>
                <h1 className="grow">{c.name} {c.code && c.code !== c.name && <span className="dim">{c.code}</span>}</h1>
                {c.archived && <span className="tag">Học kỳ đã lưu trữ</span>}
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
                  <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} onClick={() => { setTab(id); setGradeGroups(false); setMailGroup(undefined); }}>{label}</button>
                ))}
              </div>
            </div>
            <ConflictBar key={`trung-${c.id}`} c={c} />
            {c.code && !c.archived && !hasSyllabus(c.syllabus) && !quiet.includes(c.id) && (
              <div className="note row">
                <span className="grow">Lớp này chưa có đề cương. Chọn file Word để điền cột điểm và nội dung sổ đầu bài{api.mydtu.available && ", rồi đưa luôn lên MyDTU"}.</span>
                <button className="upload" onClick={() => setDialog("syllabus")}><UploadIcon />Chọn đề cương…</button>
                <button className="quiet" onClick={() => { const next = [...quiet, c.id]; setQuiet(next); localStorage.setItem("khong-nhac-de-cuong", next.join(" ").trim()); }}>Không nhắc nữa</button>
              </div>
            )}
            {tab === "attendance" && <AttendanceView key={c.id} c={c} update={update} />}
            {tab === "grades" && <GradesView key={c.id} c={c} update={update} startByGroup={gradeGroups} />}
            {tab === "students" && <StudentsView key={c.id} c={c} update={update} />}
            {tab === "groups" && <GroupsView key={c.id} c={c} update={update} onGrade={() => { setGradeGroups(true); setTab("grades"); }} onMail={(g) => { setMailGroup(g); setTab("email"); }} />}
            {tab === "email" && <EmailView key={c.id} c={c} update={update} note={note} group={mailGroup} />}
            {tab === "export" && <ExportView key={c.id} c={c} update={update} incoming={forms.filter((x) => x.id === c.id).map((x) => x.file)} onTaken={() => setForms(forms.filter((x) => x.id !== c.id))} onUpload={() => setDialog("upload")} />}
            {tab === "logbook" && <LogbookView key={c.id} c={c} update={update} classes={classes} edit={editClass} />}
            {tab === "settings" && <SettingsView key={c.id} c={c} update={update} classes={classes} edit={editClass} onDelete={remove} />}
          </>
        ) : (
          <>
          {showSide && <div className="showside">{showSide}</div>}
          <div className="empty">
            <h1>{classes.length ? "Chưa có lớp trong học kỳ này" : "Chưa có lớp nào"}</h1>
            <p className="dim">Tải file danh sách từ hệ thống (dạng DiemDanh_….xls) rồi tạo lớp. Ứng dụng sẽ tự lấy sinh viên và lịch học trong file.</p>
            <button className="primary" onClick={() => setDialog("new")}>{classes.length ? "Tạo lớp" : "Tạo lớp đầu tiên"}</button>
            {api.mydtu.available && <button style={{ marginLeft: 8 }} onClick={() => setDialog("mydtu")}>Lấy từ MyDTU…</button>}
          </div>
          </>
        )}
      </main>
      {dialog === "new" && <NewClassDialog classes={classes} onCreate={add} onClose={() => setDialog(null)} />}
      {dialog === "upload" && c && <UploadDialog c={c} classes={classes} edit={editClass} onClose={() => setDialog(null)} />}
      {dialog === "syllabus" && c && <SyllabusDialog key={c.id} c={c} update={update} classes={classes} edit={editClass} onClose={() => setDialog(null)} />}
      {dialog === "mydtu" && <MyDtuDialog classes={classes} onTake={takeMyDtu} onClose={() => setDialog(null)} />}
      {dialog === "import" && (
        <Modal title="Mở bản sao lưu" onClose={() => setDialog(null)}>
          <FileDrop accept=".qll,.json" onFiles={async ([f]) => importBackup(await f.text())}>Kéo file sao lưu (.qll) vào đây, hoặc bấm để chọn</FileDrop>
        </Modal>
      )}
      {dialog === "cloud" && <CloudDialog onClose={() => setDialog(null)} onOpen={open} />}
    </div>
    </CloudProvider>
  );
}

export const App = () => (
  <UiProvider>
    <Shell />
  </UiProvider>
);
