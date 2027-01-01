let counter = 0;
export const newId = () =>
  `${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** Bỏ dấu, viết thường, chỉ giữ chữ và số: dùng để tìm kiếm và so khớp tên. */
export const plain = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Ngày hôm nay theo giờ trên máy. */
export function today(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export const isoToVn = (iso: string) => iso.split("-").reverse().join("/");

/** Làm tròn nửa lên, tránh sai số kiểu 8.45 → 8.4. */
export function round(n: number, decimals: number) {
  const k = 10 ** decimals;
  return Math.round(n * k + 1e-7) / k;
}

export const fmt = (n: number | null | undefined, decimals = 2) =>
  n == null ? "" : String(round(n, decimals)).replace(".", ",");

/** Nhận cả "8,5" và "8.5". Trả về null khi trống, NaN khi sai. */
export function parseNum(s: string): number | null {
  const t = s.trim().replace(",", ".");
  if (!t) return null;
  return /^\d+(\.\d*)?$|^\.\d+$/.test(t) ? Number(t) : NaN;
}

/** Lấy tên chính của file: bỏ đuôi và phần " (1)" do tải lại nhiều lần. */
export const baseName = (file: string) => file.replace(/\.[^.]+$/, "").replace(/\s*\(\d+\)$/, "");

/** Lấy địa chỉ trong một ô, kể cả dạng “An <an@gmail.com>”. Không có @ thì trả về chuỗi rỗng. */
export function findEmail(raw: string): string {
  const m = raw.replace(/[\u200b-\u200d\ufeff]/g, "").match(/[^\s<>,;:"'()[\]]+@[^\s<>,;:"'()[\]]*/);
  return m ? m[0].replace(/\.+$/, "").toLowerCase() : "";
}

/** "7:00 - 9:00" → "07:00-09:00", để cùng một buổi ở hai trang ghép được với nhau. */
export const tidyTime = (t: string) => t.split("-").map((x) => x.trim().padStart(5, "0")).join("-");
