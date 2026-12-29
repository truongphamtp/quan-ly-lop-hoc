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
for name in ("MainActivity.kt", "SignInService.kt"):
    shutil.copy(here / name, main / "java" / "vn" / "quanlylophoc" / "app" / name)
(gen / "app" / "qllh.pro").write_text("-keepclassmembers class * { @android.webkit.JavascriptInterface <methods>; }\n")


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
# Dịch vụ giữ ứng dụng hoạt động trong lúc đăng nhập Google, và nút quay lại ứng dụng trên trang báo đăng nhập xong.
edit(
    manifest,
    "    <application\n",
    """    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_DATA_SYNC" />

    <application
""",
)
edit(
    manifest,
    "        </activity>",
    """            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="vn.quanlylophoc.app" android:host="mo" />
            </intent-filter>
        </activity>
        <service android:name=".SignInService" android:exported="false" android:foregroundServiceType="dataSync" />""",
)

# Icon giống bản Mac và Windows: nền xanh phủ kín khuôn icon của máy, tờ giấy ở giữa. Dự án mới sinh chỉ có logo của Tauri.
res = main / "res"
for png in (here.parent / "gen" / "icons" / "android").glob("mipmap-*/ic_launcher*.png"):
    shutil.copy(png, res / png.parent.name / png.name)  # Android 7 trở về trước
shutil.copy(here / "icon.xml", res / "drawable" / "qllh_icon.xml")
adaptive = res / "mipmap-anydpi-v26"
adaptive.mkdir(exist_ok=True)
for name in ("ic_launcher.xml", "ic_launcher_round.xml"):
    (adaptive / name).write_text(
        """<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/qllh_icon" />
    <foreground android:drawable="@drawable/qllh_icon" />
</adaptive-icon>
""",
        encoding="utf-8",
    )
(res / "values" / "qllh.xml").write_text(
    '<?xml version="1.0" encoding="utf-8"?>\n<resources><color name="qllh_icon">#1F5F5B</color></resources>\n', encoding="utf-8"
)
