export type Mark = "absent" | "excused" | "late";

export interface Student {
  id: string; // mã sinh viên
  last: string;
  first: string;
  dob: string;
  status: "active" | "withdrawn";
  /** Ngày vào lớp (yyyy-mm-dd). Các buổi trước ngày này không tính chuyên cần. */
  joined?: string;
  /** Ngày huỷ lớp (yyyy-mm-dd). */
  withdrawn?: string;
  /** Mã nhóm. */
  group?: string;
  /** Email do sinh viên cung cấp. */
  email?: string;
}

/** Một đợt thư đã gửi cho nhiều người, mỗi người một thư riêng. */
export interface MailRecord {
  id: string;
  /** Lúc bấm gửi (ISO). */
  at: string;
  /** Địa chỉ người gửi. */
  from: string;
  /** Tiêu đề và nội dung gốc, còn các chỗ tự điền như {Tên}. */
  subject: string;
  body: string;
  files: string[];
  to: {
    id: string;
    email: string;
    /** unsure: mất mạng giữa chừng nên không rõ thư đã đi hay chưa. */
    state: "wait" | "sent" | "failed" | "unsure";
    error?: string;
    /** Nội dung đã điền cho người này. */
    values: Record<string, string>;
  }[];
}

export interface Group {
  id: string;
  name: string;
  topic?: string;
  /** Mã sinh viên của nhóm trưởng. */
  leader?: string;
}

export interface Session {
  id: string;
  date: string; // yyyy-mm-dd
  time: string;
  /** Đã điểm danh. */
  taken: boolean;
  /** Thông tin cho sổ đầu bài. */
  campus?: string;
  room?: string;
  /** Địa điểm và phòng ứng dụng tự điền từ MyDTU; khác với giá trị đang có nghĩa là người dùng đã sửa. */
  auto?: string;
  content?: string;
  note?: string;
  /** Giờ thứ mấy trong buổi; không có thì suy từ giờ học. */
  hours?: number[];
}

export interface Bonus {
  id: string;
  studentId: string;
  sessionId: string | null;
  points: number;
  reason: string;
}

export interface Part {
  id: string;
  name: string;
  weight: number;
  /** Chấm theo nhóm: cả nhóm nhận điểm nhóm, trừ người có điểm riêng. */
  byGroup?: boolean;
}

/** Điểm đã chốt khi xuất: giá trị đã làm tròn và số điểm cộng đã dùng cho cột này. */
export interface Lock {
  at: string;
  values: Record<string, { score: number; used: number }>;
}

export interface Column {
  id: string;
  name: string;
  weight: number; // %
  max: number;
  kind: "attendance" | "manual" | "average";
  parts: Part[];
  /** Cột trung bình: bài chưa có điểm tính là 0 (nếu không thì bỏ qua). */
  missingAsZero: boolean;
  /** Như Part.byGroup, cho cột nhập điểm trực tiếp. */
  byGroup?: boolean;
  lock?: Lock;
}

export interface Rules {
  base: number;
  absent: number;
  excused: number;
  /** Mỗi sinh viên được nghỉ bấy nhiêu lần đầu tiên mà không bị trừ điểm. */
  freeAbsences: number;
  /** Bao nhiêu lần muộn bằng 1 vắng. 0 = không trừ khi đi muộn. */
  latePerAbsence: number;
  lateRemainder: "ignore" | "prorate";
  /** Cảnh báo khi số buổi vắng (gồm cả lần được miễn và muộn quy đổi) đạt mức này. 0 = tắt. */
  warnAt: number;
  /** Thứ tự các cột nhận điểm cộng, và 1 điểm cộng tương đương bao nhiêu điểm của cột. */
  bonusTargets: { columnId: string; rate: number }[];
  decimals: 0 | 1 | 2;
}

export interface ExportRecord {
  at: string;
  columnName: string;
  fileName: string;
  count: number;
}

export interface ClassRoom {
  version: 2;
  id: string;
  name: string;
  code: string;
  term: string;
  /** Lớp thuộc học kỳ đã lưu trữ, ẩn khỏi danh sách chính. */
  archived: boolean;
  createdAt: string;
  students: Student[];
  sessions: Session[];
  marks: Record<string, Record<string, Mark>>; // buổi → sinh viên → ký hiệu
  bonuses: Bonus[];
  columns: Column[];
  grades: Record<string, Record<string, number>>; // cột hoặc bài → sinh viên → điểm
  groups?: Group[];
  groupGrades?: Record<string, Record<string, number>>; // cột hoặc bài → nhóm → điểm
  /** Tỷ lệ % điểm nhóm mỗi người được hưởng, theo cột hoặc bài. Không có thì là 100. */
  shares?: Record<string, Record<string, number>>; // cột hoặc bài → sinh viên → %
  rules: Rules;
  exports: ExportRecord[];
  /** Loại hình đào tạo (LEC, LAB, PRJ...), dùng cho phiếu kê khối lượng. */
  kind?: string;
  /** Số tín chỉ sửa tay. Không có thì lấy theo danh mục môn học. */
  credits?: number;
  /** Đề cương đã dùng, để lớp khác cùng môn lấy lại mà không phải tải file. */
  syllabus?: import("./syllabus").Syllabus;
  /** Thư đã gửi từ ứng dụng. */
  mails?: MailRecord[];
  /** Lớp có mấy người dạy. Không có thì suy từ những người đã được chia sẻ lớp. */
  teachers?: 1 | 2;
  /** Thông tin đầu trang sổ đầu bài đã sửa tay. */
  logbook?: { subject: string; subjectCode: string; classCode: string };
}

export type Cell = string | number | boolean | null;
export interface Sheet {
  name: string;
  rows: Cell[][];
}
