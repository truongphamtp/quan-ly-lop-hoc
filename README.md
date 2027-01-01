# Quản lý lớp học

Ứng dụng cho macOS (11 trở lên) và Windows (10, 11) quản lý điểm danh, điểm cộng và bảng điểm, đọc file `.xls` tải từ hệ thống của trường và xuất ra `.xlsx` để tải lên lại.

## Dùng ứng dụng

**Lấy từ MyDTU** (Mac, Windows): bấm nút này, tự đăng nhập trong cửa sổ MyDTU; ứng dụng đọc danh sách lớp, sinh viên, lịch học, phòng, cơ sở và đề cương, cho xem trước rồi mới nhận. File tải trong cửa sổ đó (danh sách lớp, đề cương Word, `CLASS_….xls`) cũng được nhận luôn. Ứng dụng không đọc mật khẩu và không ghi gì lên MyDTU ở bước này. Không dùng được thì làm như sau:

**Đưa điểm lên MyDTU** (tab Xuất điểm, Mac và Windows): chọn cột điểm của một hoặc nhiều lớp, ứng dụng kiểm tra, điền và gắn sẵn file; bạn tự bấm "Upload Điểm" và nhập mật khẩu trên MyDTU. Sau mỗi cột, ứng dụng đọc lại điểm để đối chiếu, thấy lệch thì dừng.

1. **Tạo lớp**: kéo file `DiemDanh_….xls` vào, đặt các cột điểm. Tên cột nên giống trên hệ thống.
2. **Quy định & cài đặt**: mức trừ khi vắng, muộn, số lần nghỉ được miễn cho mỗi sinh viên, thứ tự và tỷ lệ các cột nhận điểm cộng. Lớp mới mặc định không miễn trừ và không dùng điểm cộng.
3. **Điểm danh**: chỉ bấm vào người vắng, muộn, có phép. Nút `+` để cộng điểm.
4. **Bảng điểm**: gõ hoặc dán điểm từ Excel. Bấm vào tên để xem cách tính.
5. **Sinh viên → Cập nhật từ file**: khi có người huỷ hoặc thêm vào lớp, hoặc lịch có buổi bổ sung. Buổi mới tự vào lịch điểm danh, buổi đổi giờ trong ngày được giữ nguyên dữ liệu.
6. **Xuất điểm**: kéo file `CLASS_….xls` vào, xem cảnh báo, xuất `.xlsx`. Cột đã xuất được khoá điểm.
7. **Học kỳ**: lớp được gom theo học kỳ ở cột bên trái. Bấm **Lưu trữ** khi hết kỳ, dữ liệu vẫn giữ nguyên.
8. **Sao lưu**: lưu lớp ra file `.qll`. Bấm đúp file để mở lại trong ứng dụng.
9. **Xuất Excel** trong Điểm danh: bảng theo dõi vắng, muộn để gửi sinh viên.
10. **Sổ đầu bài**: điền vào đúng file mẫu của trường. Hết chỗ thì thêm trang tính giống hệt. Trường đổi mẫu thì tải mẫu mới lên. Bấm **Điền theo đề cương…** (hoặc chọn đề cương khi tạo lớp) để lấy cột điểm và nội dung từng buổi từ file Word của đề cương; điểm thi cuối kỳ do trường nhập nên không thêm sẵn. Lớp tạo sau của cùng môn, cùng loại hình tự lấy lại đề cương đó. **Đưa đề cương lên MyDTU** (Mac, Windows): đi tiếp ngay từ bước trên với cùng file Word, hoặc bấm riêng trong Quy định & cài đặt; xem trước, bấm lưu, ứng dụng nhập tỷ lệ điểm, nội dung đề cương, CLO, CONT, bài giảng theo lịch cho các lớp cùng môn rồi đối chiếu. Đề cương đã duyệt, đã hết hạn thì không sửa; không xoá dòng nào có sẵn; đề cương cũ được giữ lại trong thư mục dữ liệu của ứng dụng. Nội dung có hai cách ghi: chỉ ghi chương, hoặc ghi nội dung của chương (buổi nào dài quá ô thì ghi số chương).
11. **Google Drive** (góc trái dưới): đăng nhập để lưu lớp lên Drive, dùng nhiều máy và mời người dạy chung trong **Quy định & cài đặt → Dạy chung**.
12. **Phiếu kê khối lượng** (dưới tên mỗi học kỳ): kê các lớp của kỳ vào mẫu KL 05 và KL 06, mỗi lớp một dòng riêng, mỗi phiếu in vừa một trang A4. Tên môn và số tín chỉ tự lấy theo mã lớp (`src/core/subjects.json`); giờ quy định là 15 giờ một tín chỉ, Tranh tài giải pháp 396, 496 là 45 giờ; giờ thực tế bằng giờ quy định, sửa được trong bảng. Chọn **Loại hình** khi tạo lớp hoặc ở màn hình Điểm danh.
13. **Nhóm & Email → Nhóm**: chia nhóm một lần cho cả kỳ (ngẫu nhiên, dán từ Excel 5 cột: MSSV hoặc họ tên, nhóm, email, đề tài, nhóm trưởng (điền X); hoặc chọn tay). Chấm điểm nhóm ở **Bảng điểm → Theo nhóm**, lọc nhóm và cộng điểm cả nhóm ở **Điểm danh**. Trong **Theo sinh viên**, cột **% điểm nhóm** đặt mức hưởng của từng người: điểm cá nhân = % × điểm nhóm (0 đến 200%, không vượt điểm tối đa của cột). Danh sách điểm danh và bảng điểm hiện tên nhóm, chọn được **Xếp theo STT** hoặc **Xếp theo nhóm**.
14. **Nhóm & Email → Email**: lưu email sinh viên cung cấp, soạn thư cho cả lớp, theo nhóm, chỉ nhóm trưởng hoặc từng người. Mỗi người nhận một thư riêng, gửi từ Gmail của chính giảng viên; phải xem trước rồi bấm **Gửi**. Mẫu **Tổng kết cuối môn** tự điền chuyên cần, mọi cột điểm và tổng của riêng từng người. Quyền gửi thư chỉ được hỏi ở lần gửi đầu tiên. **Thư đã gửi** giữ nội dung, người nhận và ngày gửi.

Dữ liệu nằm trong `~/Library/Application Support/vn.quanlylophoc.app`, mỗi lớp một file, có bản sao lưu theo ngày.

### Lần mở đầu tiên

Bản cài chưa ký bằng tài khoản Apple Developer nên macOS sẽ chặn. Trên macOS 11 đến 14: bấm chuột phải vào ứng dụng, chọn **Mở**. Trên macOS 15 trở lên: mở một lần cho hiện cảnh báo, rồi vào **Cài đặt hệ thống → Quyền riêng tư & Bảo mật → Vẫn mở**.

### Đăng ký ứng dụng với Google (làm một lần)

Phần đăng nhập chỉ hiện khi bản cài có mã ứng dụng của Google.

1. Vào [console.cloud.google.com](https://console.cloud.google.com), tạo dự án mới.
2. **APIs & Services → Library**: bật **Google Drive API**, **Google Picker API** và **Gmail API**.
3. **Google Auth Platform → Branding**: đặt tên ứng dụng, email liên hệ, trang chủ, chính sách riêng tư và tên miền (trang web nằm ở kho `quan-ly-lop-hoc-web`; thiếu thì nút Publish app bị mờ). **Audience**: chọn **External**, rồi bấm **Publish app** (để ở chế độ Testing thì cứ 7 ngày phải đăng nhập lại).
4. **Data Access**: thêm quyền `.../auth/drive.file` và `.../auth/gmail.send`. Quyền sau thuộc loại nhạy cảm: khi chưa được Google xác minh, người dùng thấy trang cảnh báo lúc cho phép, và tối đa 100 tài khoản cho phép được.
5. **Clients → Create client**: loại **Desktop app**. Chép **Client ID** và **Client secret**.
6. Trên GitHub, mở kho này, **Settings → Secrets and variables → Actions**, tạo hai secret `GOOGLE_CLIENT_ID` và `GOOGLE_CLIENT_SECRET`, rồi chạy lại **Actions → Tạo bản cài macOS** và **Tạo bản cài Windows → Run workflow**.

Cách đồng bộ: mỗi lớp là một file JSON trong thư mục “Quản lý lớp học” trên Drive. Từng ô dữ liệu mang dấu máy và số thứ tự (`src/core/sync.ts`), nên hai người sửa cùng lúc vẫn gộp được. Phiên đăng nhập nằm trong `google.json` trong thư mục dữ liệu, chỉ tài khoản đang dùng máy đọc được.

### Bản Windows

**Actions → Tạo bản cài Windows** chạy khi được bấm, tạo artifact `quan-ly-lop-hoc-windows` có `CaiDat-QuanLyLopHoc-<phiên bản>.exe` để cài thẳng lên máy.

Mặc định không tạo gói cho Microsoft Store. Khi cần thì bật ô **Tạo thêm gói MSIX cho Microsoft Store** để có thêm `QuanLyLopHoc-<phiên bản>-store.msix` nộp lên Partner Center. Gói này chưa ký nên không cài trực tiếp được, Microsoft ký khi đăng.

Tên và mã nhà phát hành nằm trong `src-tauri/windows/store.json`, phải trùng với trang **Product identity** của ứng dụng trên Partner Center. Mỗi lần nộp phải tăng `version` trong `src-tauri/tauri.conf.json`.

Bản từ Store và bản `.exe` có thể giữ dữ liệu ở hai nơi khác nhau. Muốn chuyển thì lưu bản sao `.qll` ở bản này rồi mở ở bản kia.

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
