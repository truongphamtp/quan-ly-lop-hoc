"""Bấm Đăng nhập Google trên máy ảo rồi xem trình duyệt có mở, và ứng dụng ở nền có còn trả lời trình duyệt không."""
import base64
import re
import socket
import subprocess
import time

from thu import APP, adb, find, label, nodes, shot, tap


def listening():
    """Các cổng 127.0.0.1 mà ứng dụng đang chờ."""
    uid = re.search(r"(?:userId|appId)=(\d+)", adb("shell", "dumpsys", "package", APP))[1]
    out = adb("shell", "cat", "/proc/net/tcp", check=False) + adb("shell", "cat", "/proc/net/tcp6", check=False)
    rows = [x.split() for x in out.splitlines()]
    return [int(x[1].split(":")[1], 16) for x in rows if len(x) > 7 and x[3] == "0A" and x[7] == uid]


def ask(port):
    adb("forward", "tcp:45555", f"tcp:{port}")
    s = socket.create_connection(("127.0.0.1", 45555), 5)
    s.settimeout(12)
    t = time.time()
    s.sendall(b"GET /?state=thu HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
    try:
        got = s.recv(200)
    except socket.timeout:
        got = b""
    return got.split(b"\r\n")[0].decode(), round(time.time() - t, 1)


def small(name):
    """In ảnh nhỏ ra nhật ký, để xem được mà không cần tải gói."""
    r = subprocess.run(["convert", f"anh/{name}.png", "-resize", "300", "-quality", "35", "jpg:-"], capture_output=True)
    print("ANH", name, base64.b64encode(r.stdout).decode(), flush=True)


def main():
    adb("shell", "settings", "put", "global", "hide_error_dialogs", "1")
    adb("root", check=False)
    time.sleep(3)
    if any(label(n) == "Wait" for n in nodes()):
        tap("^Wait$")
        time.sleep(5)
    adb("shell", "am", "start", "-W", "-n", f"{APP}/.MainActivity")
    find("^Đăng nhập Google")
    time.sleep(20)  # Máy ảo vừa khởi động còn đổi cấu hình màn hình.
    tap("^Đăng nhập Google")
    time.sleep(4)
    shot("google-1")
    # Bộ đọc màn hình của máy ảo không thấy hộp thoại vừa mở, nên bấm theo vị trí trên màn hình 1080x2400.
    adb("shell", "input", "tap", "285", "1434")
    time.sleep(8)
    print("màn hình trên cùng:", [x.strip()[:160] for x in adb("shell", "dumpsys", "activity", "activities").splitlines() if "ResumedActivity" in x][:2])
    for _ in range(4):
        for b in ("Use without an account", "Accept & continue", "No thanks", "Got it", "More"):
            if any(re.search(b, label(n)) for n in nodes()):
                tap(b)
        time.sleep(3)
    print("trình duyệt hiện:", [label(n)[:80] for n in nodes() if label(n)][:25])
    shot("google")
    small("google")
    ports = listening()
    print("cổng đang chờ:", ports)
    # Người dùng chuyển qua vài ứng dụng để lấy mã xác minh; Android cho ứng dụng nền ngủ sau 2 giây thay vì 10 phút.
    adb("shell", "device_config", "put", "activity_manager", "freeze_debounce_timeout", "2000", check=False)
    for a in ("android.settings.SETTINGS", "android.settings.WIFI_SETTINGS"):
        adb("shell", "am", "start", "-a", a, check=False)
        time.sleep(3)
    for pkg in ("com.google.android.apps.messaging", "com.google.android.dialer", "com.google.android.contacts", "com.android.chrome"):
        adb("shell", "monkey", "-p", pkg, "-c", "android.intent.category.LAUNCHER", "1", check=False)
        time.sleep(4)
    ok = bool(ports)
    for wait in (1, 15):
        time.sleep(wait)
        pid = adb("shell", "pidof", APP, check=False).strip()
        state = [adb("shell", "cat", f"/proc/{pid}/oom_score_adj", check=False).strip()]
        state += [x.strip()[:120] for x in adb("shell", "dumpsys", "activity", "processes", APP).splitlines() if "isFrozen" in x][:2]
        try:
            r = ask(ports[0]) if ports else ("không có cổng", 0)
        except OSError as e:
            r = (repr(e), 0)
        print(f"trả lời trình duyệt: {r}, mức ưu tiên và đóng băng: {state}", flush=True)
        ok = ok and r[0].startswith("HTTP")
    print("dịch vụ:", [x.strip()[:160] for x in adb("shell", "dumpsys", "activity", "services", APP).splitlines() if "ServiceRecord" in x or "isForeground" in x][:4])
    print("nhật ký:", [x[:200] for x in adb("logcat", "-d", check=False).splitlines() if re.search(r"freez|froze", x) and APP in x][:5])
    if not ok:
        raise SystemExit("KHÔNG ĐẠT: ứng dụng không trả lời trình duyệt")
    print("ĐẠT: ứng dụng vẫn trả lời khi trình duyệt đang mở")

    # Nút "Quay lại ứng dụng" trên trang báo đăng nhập xong.
    adb("shell", "am", "start", "-W", "-a", "android.intent.action.VIEW", "-c", "android.intent.category.BROWSABLE", "-d", f"{APP}://mo")
    time.sleep(4)
    shot("quay-lai")
    small("quay-lai")
    top = adb("shell", "dumpsys", "activity", "activities")
    if not re.search(r"topResumedActivity=.*" + re.escape(APP), top):
        raise SystemExit("KHÔNG ĐẠT: không quay lại được ứng dụng")
    print("ĐẠT: quay lại ứng dụng")


main()
