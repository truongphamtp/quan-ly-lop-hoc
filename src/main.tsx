import React from "react";
import { createRoot } from "react-dom/client";
import { message } from "./api";
import { App } from "./ui/App";
import "./ui/style.css";

/** Lỗi khi vẽ giao diện: báo rõ thay vì để cửa sổ trắng. Mọi thay đổi đã được lưu ngay khi nhập. */
class Guard extends React.Component<{ children: React.ReactNode }, { error: string }> {
  state = { error: "" };
  static getDerivedStateFromError = (e: unknown) => ({ error: message(e) || "không rõ" });
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="empty">
        <h1>Ứng dụng gặp lỗi</h1>
        <p className="dim">Dữ liệu lớp vẫn được lưu trên máy. Bấm nút dưới để mở lại. Nếu lỗi lặp lại, hãy chụp màn hình này gửi người phát triển.</p>
        <p className="dim">{this.state.error}</p>
        <button className="primary" onClick={() => location.reload()}>Mở lại</button>
      </div>
    );
  }
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Guard>
      <App />
    </Guard>
  </React.StrictMode>,
);
