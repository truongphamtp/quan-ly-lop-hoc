"""Cài APK lên máy ảo rồi dùng thử như người dùng: mở, nhận file .qll, điểm danh, đóng mở lại, xuất Excel."""
import pathlib
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

APP = "vn.quanlylophoc.app"
shots = pathlib.Path("anh")
shots.mkdir(exist_ok=True)


def adb(*a, check=True):
    r = subprocess.run(["adb", *a], capture_output=True, text=True)
    if check and r.returncode:
        raise SystemExit(f"adb {' '.join(a)}: {r.stdout}{r.stderr}")
    return r.stdout


def nodes():
    adb("shell", "uiautomator", "dump", "/sdcard/ui.xml", check=False)
    try:
        return list(ET.fromstring(adb("exec-out", "cat", "/sdcard/ui.xml", check=False)).iter("node"))
    except ET.ParseError:
        return []


def label(n):
    return (n.get("text") or n.get("content-desc") or "").strip()


def shot(name):
    with open(shots / f"{name}.png", "wb") as f:
        subprocess.run(["adb", "exec-out", "screencap", "-p"], stdout=f)


def find(pattern, wait=40):
    end = time.time() + wait
    seen = []
    while time.time() < end:
        seen = nodes()
        # Màn hình chính của máy ảo hay bị treo lúc mới khởi động và che mất ứng dụng.
        for n in seen:
            if label(n) == "Wait" and any("isn't responding" in label(x) and "Quản lý" not in label(x) for x in seen):
                x1, y1, x2, y2 = map(int, re.findall(r"\d+", n.get("bounds")))
                adb("shell", "input", "tap", str((x1 + x2) // 2), str((y1 + y2) // 2))
        for n in seen:
            if re.search(pattern, label(n)) and n.get("bounds") != "[0,0][0,0]":
                return n
        time.sleep(1)
    shot("loi")
    print("Đang hiện:", [label(n) for n in seen if label(n)][:60])
    print(adb("logcat", "-d", "-t", "120", "*:E", check=False)[-5000:])
    raise SystemExit(f"KHÔNG THẤY: {pattern}")


def tap(pattern):
    x1, y1, x2, y2 = map(int, re.findall(r"\d+", find(pattern).get("bounds")))
    adb("shell", "input", "tap", str((x1 + x2) // 2), str((y1 + y2) // 2))
    time.sleep(1)


def ok(text):
    print("ĐẠT:", text, flush=True)


def main():
    apk = next(pathlib.Path(sys.argv[1]).glob("*.apk"))
    adb("install", str(apk))
    adb("shell", "am", "start", "-W", "-n", f"{APP}/.MainActivity")
    find("Tạo lớp mới|Tạo lớp đầu tiên")
    shot("1-mo")
    ok("mở ứng dụng")

    # Mở file .qll do ứng dụng khác đưa sang, qua địa chỉ content://.
    adb("push", "src-tauri/windows/thu.qll", "/sdcard/Download/thu.qll")
    adb("shell", "content", "call", "--uri", "content://media", "--method", "scan_file", "--arg", "/sdcard/Download/thu.qll", check=False)
    time.sleep(2)
    row = adb("shell", "content", "query", "--uri", "content://media/external/file", "--projection", "_id:_display_name")
    m = re.search(r"_id=(\d+), _display_name=thu\.qll", row)
    if not m:
        raise SystemExit("Máy ảo chưa nhận file thử:\n" + row)
    adb("shell", "am", "start", "-W", "-a", "android.intent.action.VIEW", "-d", f"content://media/external/file/{m[1]}",
        "-t", "application/octet-stream", "--grant-read-uri-permission", "-n", f"{APP}/.MainActivity")
    find("Điểm danh")
    shot("2-lop")
    ok("mở lớp từ file .qll")

    # Dữ liệu còn sau khi tắt hẳn ứng dụng.
    adb("shell", "am", "force-stop", APP)
    adb("shell", "am", "start", "-W", "-n", f"{APP}/.MainActivity")
    find("Tạo lớp mới")
    if not any(re.search("^Bảng điểm$", label(n)) for n in nodes()):
        tap(r"\d+ SV")
    find("^Bảng điểm$")
    ok("mở lại vẫn còn lớp")

    # Lưu Excel qua hộp thoại của Android.
    tap("^Bảng điểm$")
    tap("^Lưu bảng điểm tổng")
    shot("3-luu")
    tap("(?i)^save$|^Lưu$")
    find("Đã lưu")
    shot("4-da-luu")
    files = adb("shell", "find", "/sdcard/Download", "/sdcard/Documents", "-name", "'*.xlsx'", "-size", "+1k", check=False)
    if ".xlsx" not in files:
        raise SystemExit("Không thấy file Excel vừa lưu")
    ok("xuất Excel: " + files.strip())

    adb("shell", "settings", "put", "system", "accelerometer_rotation", "0")
    adb("shell", "settings", "put", "system", "user_rotation", "1")
    time.sleep(3)
    find("^Bảng điểm$")
    shot("5-xoay")
    ok("xoay màn hình")

    # Máy gập: mở ra rồi gập lại khi ứng dụng đang chạy, không được mất lớp đang mở.
    adb("shell", "settings", "put", "system", "user_rotation", "0")
    pid = adb("shell", "pidof", APP).strip()
    for ten, size, dpi in (("6-mo-ra", "1840x2208", "420"), ("7-gap-lai", "1080x2092", "390")):
        adb("shell", "wm", "size", size)
        adb("shell", "wm", "density", dpi)
        time.sleep(4)
        find("^Bảng điểm$")
        shot(ten)
    if adb("shell", "pidof", APP, check=False).strip() != pid:
        raise SystemExit("Ứng dụng bị khởi động lại khi gập máy")
    ok("gập và mở máy")
    if not adb("shell", "pidof", APP, check=False).strip():
        raise SystemExit("Ứng dụng đã tắt giữa chừng")


if __name__ == "__main__":
    main()
