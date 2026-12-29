package vn.quanlylophoc.app

import android.os.Bundle
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // Chừa thanh trạng thái, thanh điều hướng, tai thỏ và bàn phím, để không che nút nào.
    ViewCompat.setOnApplyWindowInsetsListener(findViewById<View>(android.R.id.content)) { v, insets ->
      val s = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
      )
      v.setPadding(s.left, s.top, s.right, s.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }

  /** Giao diện gọi trước và sau khi mở trang đăng nhập Google. */
  inner class SignIn {
    /** Trả về false khi máy không cho; đăng nhập vẫn tiếp tục, chỉ kém chắc chắn hơn. */
    @JavascriptInterface
    fun start(): Boolean = runCatching { SignInService.start(this@MainActivity) }.isSuccess

    @JavascriptInterface
    fun stop() {
      runCatching { SignInService.stop(this@MainActivity) }
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    webView.addJavascriptInterface(SignIn(), "AndroidSignIn")
  }
}
