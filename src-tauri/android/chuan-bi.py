"""Sinh dự án Android của Tauri rồi thêm phần riêng của ứng dụng. Chạy từ thư mục gốc của kho mã."""
import pathlib
import shutil
import subprocess

here = pathlib.Path(__file__).parent
gen = here.parent / "gen" / "android"
main = gen / "app" / "src" / "main"

shutil.rmtree(gen, ignore_errors=True)
subprocess.run(["npx", "tauri", "android", "init", "--ci", "--skip-targets-install"], check=True)
subprocess.run(["npx", "tauri", "icon", str(here.parent / "icons" / "icon.png"), "-o", str(here.parent / "gen" / "icons")], check=True)
shutil.copy(here / "MainActivity.kt", main / "java" / "vn" / "quanlylophoc" / "app" / "MainActivity.kt")


def edit(path, old, new):
    text = path.read_text(encoding="utf-8")
    assert text.count(old) == 1, f"{path}: mẫu của Tauri đã đổi, không thấy {old!r}"
    path.write_text(text.replace(old, new), encoding="utf-8")


manifest = main / "AndroidManifest.xml"
# Phiên đăng nhập Google và dữ liệu sinh viên không đi theo bản sao lưu tự động của máy.
edit(manifest, "    <application\n", '    <application\n        android:allowBackup="false"\n')
# Zalo, Gmail, Files gửi file .qll dưới dạng "file không rõ loại".
edit(
    manifest,
    "        </activity>",
    """            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:scheme="content" android:mimeType="application/octet-stream" />
            </intent-filter>
        </activity>""",
)
# Hai màn hình của máy gập có thể khác mật độ điểm ảnh. Không khai báo thì Android dựng lại ứng dụng và mất chỗ đang mở.
edit(manifest, "|screenLayout|uiMode\"", "|screenLayout|uiMode|density|fontScale|layoutDirection|navigation\"")
