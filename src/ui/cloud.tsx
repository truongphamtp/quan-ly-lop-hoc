import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import * as api from "../api";
import { android } from "../api";
import { Syncer, type Link } from "../core/engine";
import { describe, show, type Conflict } from "../core/sync";
import type { ClassRoom } from "../core/types";
import { Modal, useUi } from "./kit";

const EVERY = 20_000;
const AFTER_EDIT = 2_500;

export interface Cloud {
  /** Bản cài có phần Google hay không. */
  available: boolean;
  email: string | null;
  /** Đã được phép gửi thư từ tài khoản này. */
  mail: boolean;
  busy: boolean;
  error: string;
  at: Date | null;
  syncer: Syncer | null;
  signIn: () => Promise<void>;
  allowMail: () => Promise<void>;
  signOut: () => Promise<void>;
  /** Đồng bộ ngay. */
  sync: () => Promise<void>;
  open: (fileIds: string[]) => Promise<string[]>;
}
const CloudContext = createContext<Cloud>(null!);
export const useCloud = () => useContext(CloudContext);
export const CloudProvider = CloudContext.Provider;

interface Host {
  classes: () => ClassRoom[];
  apply: (c: ClassRoom) => Promise<void>;
  saved: () => Promise<void>;
}

/** `edited` đổi giá trị mỗi khi có lớp thay đổi, để đẩy lên Drive sau vài giây. */
export function useCloudState(ready: boolean, host: Host, edited: unknown): Cloud {
  const [available, setAvailable] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const [mail, setMail] = useState(false);
  const [syncer, setSyncer] = useState<Syncer | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [at, setAt] = useState<Date | null>(null);
  const hostRef = useRef(host);
  hostRef.current = host;
  const running = useRef<Promise<void> | null>(null);

  useEffect(() => {
    (async () => {
      const texts = await api.google.links();
      const links = texts.flatMap((t) => {
        try {
          return [JSON.parse(t) as Link];
        } catch {
          return []; // Mất thông tin đồng bộ thì lần sau gộp lại từ đầu, không mất dữ liệu lớp.
        }
      });
      setSyncer(
        new Syncer(
          {
            ...api.google,
            classes: () => hostRef.current.classes(),
            apply: (c) => hostRef.current.apply(c),
            saved: () => hostRef.current.saved(),
            now: () => Date.now(),
          },
          links,
        ),
      );
      const s = await api.google.status();
      setAvailable(s.available);
      setEmail(s.email);
      setMail(s.mail);
    })().catch((e) => setError(api.message(e)));
  }, []);

  const sync = useCallback((): Promise<void> => {
    if (!syncer || !email) return Promise.resolve();
    if (running.current) return running.current;
    setBusy(true);
    const p = syncer
      .run(email)
      .then(
        () => {
          setError([...syncer.errors.values()][0] ?? "");
          setAt(new Date());
        },
        (e) => setError(api.message(e)),
      )
      .finally(() => {
        running.current = null;
        setBusy(false);
      });
    running.current = p;
    return p;
  }, [syncer, email]);

  useEffect(() => {
    if (!ready || !email || !syncer) return;
    void sync();
    const again = () => void sync();
    const timer = setInterval(again, EVERY);
    window.addEventListener("focus", again);
    window.addEventListener("online", again);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", again);
      window.removeEventListener("online", again);
    };
  }, [ready, email, syncer, sync]);

  useEffect(() => {
    if (!ready || !email) return;
    // Đang đồng bộ dở thì chờ xong rồi chạy thêm lượt nữa, để thay đổi cuối cùng luôn được đẩy lên.
    const t = setTimeout(() => void (running.current ?? Promise.resolve()).then(sync), AFTER_EDIT);
    return () => clearTimeout(t);
  }, [edited, ready, email, sync]);

  return useMemo(
    () => ({
      available, email, mail, busy, error, at, syncer, sync,
      signIn: async () => {
        const s = await api.google.signIn();
        setEmail(s.email);
        setMail(s.mail);
        setError("");
      },
      allowMail: async () => {
        const s = await api.google.allowMail();
        setEmail(s.email);
        setMail(s.mail);
        setError("");
      },
      signOut: async () => {
        await running.current;
        await api.google.signOut();
        setEmail(null);
        setMail(false);
        setError("");
        setAt(null);
      },
      open: async (ids) => {
        if (!syncer || !email) return [];
        const out: string[] = [];
        for (const id of ids) out.push(await syncer.open(email, id));
        return out;
      },
    }),
    [available, email, mail, busy, error, at, syncer, sync],
  );
}

const clock = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

/** Nút tài khoản ở cuối cột bên trái. */
export function CloudButton({ onClick }: { onClick: () => void }) {
  const c = useCloud();
  if (!c.available) return null;
  const state = c.error ? "Chưa đồng bộ được" : c.busy && !c.at ? "Đang đồng bộ…" : c.at ? `Đã đồng bộ lúc ${clock(c.at)}` : "Google Drive";
  return (
    <button className="account" onClick={onClick}>
      {c.email ? <><b>{c.email}</b><small className={c.error ? "badtext" : ""}>{state}</small></> : "Đăng nhập Google…"}
    </button>
  );
}

/** Lấy mã file từ liên kết trong email mời của Google. */
const idFromLink = (s: string) => s.match(/\/d\/([\w-]{15,})|[?&]id=([\w-]{15,})/)?.slice(1).find(Boolean) ?? (/^[\w-]{20,}$/.test(s.trim()) ? s.trim() : "");

export function CloudDialog({ onClose, onOpen }: { onClose: () => void; onOpen: (classId: string) => void }) {
  const ui = useUi();
  const c = useCloud();
  const [waiting, setWaiting] = useState(false);
  const [link, setLink] = useState("");
  const wait = async (f: () => Promise<void>) => {
    setWaiting(true);
    try {
      await f();
    } catch (e) {
      ui.toast(api.message(e), true);
    } finally {
      setWaiting(false);
    }
  };
  const pick = () =>
    wait(async () => {
      const id = idFromLink(link);
      if (link.trim() && !id) throw new Error("Liên kết không đúng. Hãy chép lại từ email mời, hoặc để trống.");
      const opened = await c.open(await api.google.pick(id ? [id] : []));
      if (!opened.length) return ui.toast("Bạn chưa chọn file nào.", true);
      ui.toast(`Đã mở ${opened.length} lớp được chia sẻ.`);
      onOpen(opened[0]);
      onClose();
    });
  const signOut = async () => {
    if (await ui.ask({ title: "Đăng xuất Google?", text: "Các lớp vẫn còn trên máy này và trên Google Drive, nhưng thay đổi mới sẽ không được đồng bộ.", ok: "Đăng xuất" })) await wait(c.signOut);
  };
  const hidden = [...(c.syncer?.links.values() ?? [])].filter((l) => l.hidden && l.fileId && l.account === c.email);
  return (
    <Modal title="Google Drive" onClose={() => { if (waiting) void api.google.cancel(); onClose(); }}>
      <div className="stack">
        {waiting && (
          <div className="note row">
            <span className="grow">Đang chờ bạn làm xong trong trình duyệt…{android && " Xong thì bấm “Quay lại ứng dụng” trên trang đó."}</span>
            <button onClick={() => void api.google.cancel()}>Huỷ</button>
          </div>
        )}
        {!c.email ? (
          <>
            <p>Đăng nhập để lưu mọi lớp lên Google Drive của bạn, dùng trên nhiều máy và dạy chung với người khác. Khi mất mạng bạn vẫn điểm danh được, có mạng ứng dụng tự đồng bộ.</p>
            <p className="dim">Ứng dụng chỉ mở được các file do nó tạo hoặc bạn chọn, không xem được phần còn lại trong Drive.</p>
            <button className="primary" disabled={waiting} onClick={() => wait(c.signIn)}>Đăng nhập bằng Google</button>
          </>
        ) : (
          <>
            <div className="card stack">
              <div className="row">
                <span className="grow"><b>{c.email}</b><br /><small>{c.at ? `Đồng bộ lần cuối lúc ${clock(c.at)}` : "Chưa đồng bộ"}. Dữ liệu nằm trong thư mục “Quản lý lớp học” trên Drive.</small></span>
                <button disabled={c.busy} onClick={() => void c.sync()}>{c.busy ? "Đang đồng bộ…" : "Đồng bộ ngay"}</button>
              </div>
              {c.error && <div className="note bad">{c.error}</div>}
              <div className="row">
                {c.error && <button className="primary" disabled={waiting} onClick={() => wait(c.signIn)}>Đăng nhập lại</button>}
                <button disabled={waiting} onClick={signOut}>Đăng xuất</button>
              </div>
            </div>
            <div className="card stack">
              <div><h3>Mở lớp được chia sẻ</h3><small>Khi có người mời bạn dạy chung, bấm nút dưới và chọn file của lớp trong trang Google hiện ra. Chỉ cần làm một lần cho mỗi lớp.</small></div>
              <input aria-label="Liên kết trong email mời" placeholder="Dán liên kết trong email mời (không bắt buộc)" value={link} onChange={(e) => setLink(e.target.value)} style={{ width: "100%" }} />
              <button className="primary" disabled={waiting} onClick={pick}>Chọn lớp trên Google Drive…</button>
            </div>
            {hidden.length > 0 && (
              <div className="card stack">
                <div><h3>Đã xoá khỏi máy này</h3><small>Các lớp này vẫn còn trên Google Drive.</small></div>
                {hidden.map((l) => (
                  <div className="row" key={l.classId}>
                    <span className="grow">{l.name}</span>
                    <button disabled={waiting} onClick={() => wait(async () => { const [id] = await c.open([l.fileId]); onOpen(id); onClose(); })}>Mở lại</button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

/** Phần “Dạy chung” trong cài đặt của lớp. */
export function ShareCard({ c }: { c: ClassRoom }) {
  const ui = useUi();
  const cloud = useCloud();
  const link = cloud.syncer?.links.get(c.id);
  const fileId = cloud.email && link?.account === cloud.email ? link.fileId : "";
  const [people, setPeople] = useState<api.Person[] | null>(null);
  const [mail, setMail] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => setPeople(fileId ? await api.google.people(fileId) : null), [fileId]);
  useEffect(() => void load().catch(() => setPeople(null)), [load]);
  if (!cloud.available) return null;
  const act = async (f: () => Promise<void>) => {
    setBusy(true);
    try {
      await f();
      await load();
    } catch (e) {
      ui.toast(api.message(e), true);
    } finally {
      setBusy(false);
    }
  };
  const invite = () =>
    act(async () => {
      await cloud.sync();
      const msg = `Mời bạn dạy chung lớp ${[c.code, c.name].filter(Boolean).join(" - ")}. Mở ứng dụng Quản lý lớp học, đăng nhập Google bằng địa chỉ này, bấm vào tên tài khoản ở góc trái dưới rồi chọn “Chọn lớp trên Google Drive”. Có thể dán liên kết trong email này vào ô bên trên nút đó.`;
      await api.google.share(fileId, mail.trim(), msg);
      setMail("");
      ui.toast("Google đã gửi email mời.");
    });
  return (
    <div className="card stack">
      <div>
        <h3>Dạy chung</h3>
        <small>Người được mời điểm danh, nhập điểm trên cùng lớp này. Mỗi người xuất sổ đầu bài mang tên mình, các thông tin khác giống nhau.</small>
      </div>
      {!cloud.email ? (
        <div className="note">Đăng nhập Google ở góc trái dưới để mời người dạy cùng.</div>
      ) : !fileId ? (
        <div className="note">{cloud.syncer?.errors.get(c.id) ?? "Lớp đang được đưa lên Google Drive…"}</div>
      ) : (
        <>
          {people?.map((p) => (
            <div className="row" key={p.id}>
              <span className="grow">{p.email}{p.owner && <> <span className="tag">Chủ lớp</span></>}{p.email === cloud.email && <span className="dim"> (bạn)</span>}</span>
              {link!.owned && !p.owner && (
                <button
                  disabled={busy}
                  onClick={async () => {
                    if (await ui.ask({ title: "Ngừng chia sẻ?", text: `${p.email} sẽ không nhận và không gửi được thay đổi nữa. Bản đã có trên máy của người đó không bị xoá.`, ok: "Ngừng chia sẻ", danger: true }))
                      await act(() => api.google.unshare(fileId, p.id));
                  }}
                >
                  Ngừng chia sẻ
                </button>
              )}
            </div>
          ))}
          {link!.owned ? (
            <div className="row">
              <input className="grow" type="email" aria-label="Địa chỉ Gmail người dạy cùng" placeholder="Địa chỉ Gmail người dạy cùng" value={mail} onChange={(e) => setMail(e.target.value)} />
              <button className="primary" disabled={busy || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail.trim())} onClick={invite}>Gửi lời mời</button>
            </div>
          ) : (
            <small>Quy định tính điểm và cột điểm do chủ lớp ({link!.owner}) đặt.</small>
          )}
        </>
      )}
    </div>
  );
}

/** Báo và xử lý những chỗ hai người nhập khác nhau. */
export function ConflictBar({ c }: { c: ClassRoom }) {
  const cloud = useCloud();
  const [open, setOpen] = useState(false);
  const [, refresh] = useState(0);
  const list = cloud.syncer?.conflicts(c.id) ?? [];
  if (!list.length) return null;
  const doc = cloud.syncer!.links.get(c.id)!.doc;
  const who = (device: string) => String(doc.items[`device/${encodeURIComponent(device)}`]?.v ?? "một máy khác");
  const choose = async (x: Conflict, other: boolean) => {
    await cloud.syncer!.choose(c.id, x, other);
    refresh((n) => n + 1);
    void cloud.sync();
  };
  return (
    <div className="note row">
      <span className="grow">Có {list.length} chỗ hai người nhập khác nhau cùng lúc.</span>
      <button onClick={() => setOpen(true)}>Xem và chọn</button>
      {open && (
        <Modal title="Chọn giá trị đúng" wide onClose={() => setOpen(false)}>
          <table>
            <thead><tr><th>Mục</th><th>Đang dùng</th><th>Giá trị kia</th></tr></thead>
            <tbody>
              {list.map((x) => (
                <tr key={x.key}>
                  <td>{describe(c, x.key)}</td>
                  <td><button onClick={() => choose(x, false)}>{show(x.key, doc.items[x.key]?.v ?? null, c)}</button><br /><small>{who(x.keptBy)}</small></td>
                  <td><button onClick={() => choose(x, true)}>{show(x.key, x.other, c)}</button><br /><small>{who(x.otherBy)}</small></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Modal>
      )}
    </div>
  );
}
