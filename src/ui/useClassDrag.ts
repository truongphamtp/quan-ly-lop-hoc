import { useEffect, useRef, useState } from "react";

const HOLD = 350;
export type Drop = { id: string; target: string; after: boolean };

/** Kéo thả lớp trong danh sách. Chuột thì kéo ngay; màn hình cảm ứng thì nhấn giữ rồi kéo, để vuốt vẫn là cuộn. */
export function useClassDrag(box: HTMLElement | null, onDrop: (d: Drop) => void) {
  const [drag, setDrag] = useState<{ id: string; drop: Drop | null } | null>(null);
  const done = useRef(onDrop);
  done.current = onDrop;

  useEffect(() => {
    if (!box) return;
    let press: { id: string; x: number; y: number; touch: boolean; pointer: number } | null = null;
    let active = false;
    let drop: Drop | null = null;
    let last = { x: 0, y: 0 };
    let hold = 0;
    let scroll = 0;

    const itemAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-class]") ?? null;
    const show = () => press && setDrag({ id: press.id, drop });
    const aim = () => {
      const from = box.querySelector<HTMLElement>(`[data-class="${press!.id}"]`);
      const to = itemAt(last.x, last.y);
      drop = null;
      if (from && to && to !== from && box.contains(to) && to.closest("section") === from.closest("section")) {
        const r = to.getBoundingClientRect();
        drop = { id: press!.id, target: to.dataset.class!, after: last.y > r.top + r.height / 2 };
      }
      show();
    };
    const start = () => {
      active = true;
      show();
      // Kéo tới sát mép thì danh sách tự cuộn.
      scroll = window.setInterval(() => {
        const r = box.getBoundingClientRect();
        const by = last.y < r.top + 30 ? -8 : last.y > r.bottom - 30 ? 8 : 0;
        const before = box.scrollTop;
        box.scrollTop += by;
        if (box.scrollTop !== before) aim();
      }, 16);
    };
    const stop = () => {
      window.clearTimeout(hold);
      window.clearInterval(scroll);
      press = null;
      active = false;
      drop = null;
      setDrag(null);
    };
    const down = (e: PointerEvent) => {
      const item = (e.target as Element).closest<HTMLElement>("[data-class]");
      if (press || !item || e.button !== 0) return;
      last = { x: e.clientX, y: e.clientY };
      press = { id: item.dataset.class!, ...last, touch: e.pointerType !== "mouse", pointer: e.pointerId };
      if (press.touch) hold = window.setTimeout(start, HOLD);
    };
    const move = (e: PointerEvent) => {
      if (!press || e.pointerId !== press.pointer) return;
      last = { x: e.clientX, y: e.clientY };
      if (!active) {
        const far = Math.hypot(e.clientX - press.x, e.clientY - press.y);
        if (press.touch) return far > 10 ? stop() : undefined;
        if (far < 5) return;
        start();
      }
      aim();
    };
    const up = (e: PointerEvent) => {
      if (!press || e.pointerId !== press.pointer) return;
      const result = drop;
      if (active) {
        // Thả tay sau khi kéo không phải là bấm mở lớp.
        const eat = (c: MouseEvent) => { c.stopPropagation(); c.preventDefault(); };
        window.addEventListener("click", eat, true);
        window.setTimeout(() => window.removeEventListener("click", eat, true), 50);
      }
      stop();
      if (result) done.current(result);
    };
    const cancel = (e: PointerEvent) => press?.pointer === e.pointerId && stop();
    const key = (e: KeyboardEvent) => e.key === "Escape" && active && stop();
    const touch = (e: TouchEvent) => active && e.cancelable && e.preventDefault();
    const menu = (e: Event) => press?.touch && e.preventDefault();

    box.addEventListener("pointerdown", down);
    box.addEventListener("touchmove", touch, { passive: false });
    box.addEventListener("contextmenu", menu);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", stop);
    return () => {
      stop();
      box.removeEventListener("pointerdown", down);
      box.removeEventListener("touchmove", touch);
      box.removeEventListener("contextmenu", menu);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", stop);
    };
  }, [box]);

  const className = (id: string) =>
    !drag ? "" : drag.id === id ? " dragging" : drag.drop?.target === id ? (drag.drop.after ? " dropafter" : " dropbefore") : "";
  return { className, dragging: !!drag };
}
