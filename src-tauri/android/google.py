"""Bấm Đăng nhập Google trên máy ảo rồi xem trình duyệt có mở, và ứng dụng ở nền có còn trả lời trình duyệt không."""
import re
import socket
import time

from thu import APP, adb, find, label, nodes, shot, tap


def listening():
    """Các cổng 127.0.0.1 mà ứng dụng đang chờ."""
    uid = re.search(r"userId=(\d+)", adb("shell", "dumpsys", "package", APP))[1]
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
    try:
        tap("bằng Google$")
    except SystemExit:
        print(adb("logcat", "-b", "crash", "-d", check=False)[-3000:])
        print("\n".join(x[:220] for x in adb("logcat", "-d", check=False).splitlines() if APP in x and re.search(r"ActivityManager|ActivityTaskManager|WindowManager|Zygote", x))[-5000:])
        raise
    time.sleep(8)
    print("màn hình trên cùng:", [x.strip()[:160] for x in adb("shell", "dumpsys", "activity", "activities").splitlines() if "ResumedActivity" in x][:2])
    for _ in range(4):
        for b in ("Use without an account", "Accept & continue", "No thanks", "Got it", "More"):
            if any(re.search(b, label(n)) for n in nodes()):
                tap(b)
        time.sleep(3)
    print("trình duyệt hiện:", [label(n)[:80] for n in nodes() if label(n)][:25])
    shot("google")
    ports = listening()
    print("cổng đang chờ:", ports)
    ok = bool(ports)
    for wait in (5, 30, 30):
        time.sleep(wait)
        state = [x.strip()[:140] for x in adb("shell", "dumpsys", "activity", "processes", APP).splitlines() if "rozen" in x or "oom adj" in x or "curAdj" in x][:4]
        try:
            r = ask(ports[0]) if ports else ("không có cổng", 0)
        except OSError as e:
            r = (repr(e), 0)
        print(f"sau thêm {wait}s: {r} {state}", flush=True)
        ok = ok and r[0].startswith("HTTP")
    print(adb("logcat", "-d", check=False).count("\n"), [x[:200] for x in adb("logcat", "-d", check=False).splitlines() if re.search(r"freez|froze", x) and APP in x][:5])
    if not ok:
        raise SystemExit("KHÔNG ĐẠT: ứng dụng không trả lời trình duyệt")
    print("ĐẠT: ứng dụng vẫn trả lời khi trình duyệt đang mở")


main()
