package vn.quanlylophoc.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/**
 * Giữ ứng dụng hoạt động khi trình duyệt đang mở trang đăng nhập Google.
 * Không có nó, Android có thể cho ứng dụng ở nền ngủ và trình duyệt không trả kết quả về được.
 */
class SignInService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val builder = if (Build.VERSION.SDK_INT >= 26) {
      getSystemService(NotificationManager::class.java)
        .createNotificationChannel(NotificationChannel(CHANNEL, "Đăng nhập Google", NotificationManager.IMPORTANCE_LOW))
      Notification.Builder(this, CHANNEL)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this)
    }
    val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
    val note = builder
      .setSmallIcon(android.R.drawable.stat_notify_sync)
      .setContentTitle("Đang chờ đăng nhập Google")
      .setContentText("Làm xong trong trình duyệt rồi bấm vào đây để quay lại.")
      .setContentIntent(open)
      .build()
    if (Build.VERSION.SDK_INT >= 29) startForeground(1, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
    else startForeground(1, note)
    return START_NOT_STICKY
  }

  /** Người dùng vuốt bỏ ứng dụng. */
  override fun onTaskRemoved(rootIntent: Intent?) = stopSelf()

  companion object {
    private const val CHANNEL = "dang-nhap"

    fun start(c: Context) {
      val i = Intent(c, SignInService::class.java)
      if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i) else c.startService(i)
    }

    fun stop(c: Context) {
      c.stopService(Intent(c, SignInService::class.java))
    }
  }
}
