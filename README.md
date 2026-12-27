# Quản lý lớp học

Ứng dụng macOS (11 trở lên) quản lý điểm danh, điểm cộng và bảng điểm, đọc file `.xls` tải từ hệ thống của trường và xuất ra `.xlsx` để tải lên lại.

## Dùng ứng dụng

1. **Tạo lớp**: kéo file `DiemDanh_….xls` vào, đặt các cột điểm. Tên cột nên giống trên hệ thống.
2. **Quy định & cài đặt**: mức trừ khi vắng, muộn, số lần nghỉ được miễn cho mỗi sinh viên, thứ tự và tỷ lệ các cột nhận điểm cộng.
3. **Điểm danh**: chỉ bấm vào người vắng, muộn, có phép. Nút `+` để cộng điểm.
4. **Bảng điểm**: gõ hoặc dán điểm từ Excel. Bấm vào tên để xem cách tính.
5. **Sinh viên → Cập nhật từ file**: khi có người huỷ hoặc thêm vào lớp.
6. **Xuất điểm**: kéo file `CLASS_….xls` vào, xem cảnh báo, xuất `.xlsx`. Cột đã xuất được khoá điểm.
7. **Học kỳ**: lớp được gom theo học kỳ ở cột bên trái. Bấm **Lưu trữ** khi hết kỳ, dữ liệu vẫn giữ nguyên.
8. **Sao lưu**: lưu lớp ra file `.qll`. Bấm đúp file để mở lại trong ứng dụng.
9. **Xuất Excel** trong Điểm danh: bảng theo dõi vắng, muộn để gửi sinh viên.
10. **Sổ đầu bài**: điền vào đúng file mẫu của trường. Hết chỗ thì thêm trang tính giống hệt. Trường đổi mẫu thì tải mẫu mới lên.

Dữ liệu nằm trong `~/Library/Application Support/vn.quanlylophoc.app`, mỗi lớp một file, có bản sao lưu theo ngày.

### Lần mở đầu tiên

Bản cài chưa ký bằng tài khoản Apple Developer nên macOS sẽ chặn. Trên macOS 11 đến 14: bấm chuột phải vào ứng dụng, chọn **Mở**. Trên macOS 15 trở lên: mở một lần cho hiện cảnh báo, rồi vào **Cài đặt hệ thống → Quyền riêng tư & Bảo mật → Vẫn mở**.

## Phát triển

```bash
npm ci
npm test                                                      # tính điểm, danh sách, xuất file
cargo test --manifest-path src-tauri/Cargo.toml --workspace   # đọc/ghi Excel, lưu trữ
npx tauri dev                                                 # chạy ứng dụng
npx tauri build --target universal-apple-darwin               # tạo .dmg (cần macOS)
```

- `src/core`: toàn bộ quy tắc, không phụ thuộc giao diện.
- `src/ui`: giao diện React.
- `src-tauri/sheet`: đọc `.xls`/`.xlsx`, ghi `.xlsx`.
- `src-tauri/src`: lưu trữ và các lệnh của ứng dụng.

Không đưa file danh sách sinh viên thật vào kho mã.
