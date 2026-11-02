package com.local.qcynative

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Handler
import android.os.Looper
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.VibratorManager
import android.util.Log
import java.io.IOException

/**
 * Rings on the alarm stream at max volume with vibration until stopped. Each step can fail on its
 * own, and none may block the rest: stopping must always clear the volume and the notification.
 * The volume is stored before it goes up, so a killed process can put it back when it next runs.
 */
object FindPhone {
  private const val TAG = "QcyFindPhone"
  private const val CHANNEL_ID = "qcy_find_phone"
  private const val NOTIFICATION_ID = 7302

  /** Past the ring's own timeout: only runs when the process died, and its delete intent cleans up. */
  private const val NOTIFICATION_GRACE_MS = 5_000L

  // Vendor pattern, repeating from index 2.
  private val VIBRATION_PATTERN = longArrayOf(100, 1000, 500, 1000, 500, 1000)
  private const val VIBRATION_REPEAT_INDEX = 2

  private val mainHandler = Handler(Looper.getMainLooper())
  private var player: MediaPlayer? = null
  private var timeout: Runnable? = null
  private var ringing = false

  private inline fun attempt(what: String, step: () -> Unit) {
    try {
      step()
    } catch (e: RuntimeException) {
      Log.w(TAG, "Failed: $what", e)
    }
  }

  @Synchronized
  fun isRinging() = ringing

  @Synchronized
  fun start(context: Context, timeoutMs: Long) {
    val app = context.applicationContext
    if (!ringing) {
      ringing = true
      attempt("raise volume") { raiseVolume(app) }
      attempt("play") { player = createPlayer(app) }
      attempt("vibrate") {
        app.getSystemService(VibratorManager::class.java).defaultVibrator.vibrate(
          VibrationEffect.createWaveform(VIBRATION_PATTERN, VIBRATION_REPEAT_INDEX),
          VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM)
        )
      }
    }
    // Also on a repeat, which moves the notification's own timeout along with the ring's.
    attempt("notify") { showNotification(app, timeoutMs) }
    timeout?.let(mainHandler::removeCallbacks)
    timeout = Runnable { stop(app, "timeout") }.also {
      if (timeoutMs > 0) {
        mainHandler.postDelayed(it, timeoutMs)
      }
    }
  }

  private fun raiseVolume(context: Context) {
    val audio = context.getSystemService(AudioManager::class.java)
    // A failed save would strand the volume at maximum, so that ring keeps the current volume.
    if (QcyPrefs(context).saveFindPhoneVolume(audio.getStreamVolume(AudioManager.STREAM_ALARM))) {
      audio.setStreamVolume(
        AudioManager.STREAM_ALARM,
        audio.getStreamMaxVolume(AudioManager.STREAM_ALARM),
        0
      )
    }
  }

  @Synchronized
  fun stop(context: Context, reason: String) {
    val app = context.applicationContext
    if (!ringing) {
      recover(app)
      return
    }
    ringing = false
    timeout?.let(mainHandler::removeCallbacks)
    timeout = null
    player?.let {
      attempt("stop player") { it.stop() }
      attempt("release player") { it.release() }
    }
    player = null
    attempt("stop vibration") {
      app.getSystemService(VibratorManager::class.java).defaultVibrator.cancel()
    }
    recover(app)
    QcyEvents.emit(QcyEvents.FIND_PHONE_STOPPED, mapOf("reason" to reason))
  }

  /**
   * Clears what a ring left behind. A killed process loses the sound, but the raised volume and the
   * notification stay, and that notification's Stop has no ring to stop. Runs on every process
   * start, and from Stop with nothing ringing.
   */
  @Synchronized
  fun recover(context: Context) {
    if (ringing) {
      return
    }
    val app = context.applicationContext
    val prefs = QcyPrefs(app)
    val saved = prefs.findPhoneVolume
    if (saved >= 0) {
      attempt("restore volume") {
        app.getSystemService(AudioManager::class.java)
          .setStreamVolume(AudioManager.STREAM_ALARM, saved, 0)
      }
      prefs.clearFindPhoneVolume()
    }
    attempt("cancel notification") {
      app.getSystemService(NotificationManager::class.java).cancel(NOTIFICATION_ID)
    }
  }

  private fun createPlayer(context: Context): MediaPlayer? {
    val sources = listOf(
      RingtoneManager.getActualDefaultRingtoneUri(context, RingtoneManager.TYPE_ALARM),
      RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM),
      RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
    )
    for (uri in sources.filterNotNull()) {
      val candidate = MediaPlayer()
      try {
        candidate.setAudioAttributes(
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
        )
        candidate.setDataSource(context, uri)
        candidate.isLooping = true
        candidate.prepare()
        candidate.start()
        return candidate
      } catch (e: IOException) {
        Log.w(TAG, "Cannot play $uri", e)
      } catch (e: RuntimeException) {
        Log.w(TAG, "Cannot play $uri", e)
      }
      candidate.release()
    }
    return null
  }

  private fun showNotification(context: Context, timeoutMs: Long) {
    val manager = context.getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL_ID, "Find phone", NotificationManager.IMPORTANCE_HIGH).apply {
        setSound(null, null)
      }
    )
    val stopIntent = PendingIntent.getBroadcast(
      context,
      0,
      Intent(context, QcyFindPhoneStopReceiver::class.java),
      PendingIntent.FLAG_IMMUTABLE
    )
    val builder = Notification.Builder(context, CHANNEL_ID)
      .setSmallIcon(R.drawable.qcy_ic_status)
      .setContentTitle("Find phone")
      .setContentText("Your watch is looking for this phone")
      .setCategory(Notification.CATEGORY_ALARM)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .addAction(Notification.Action.Builder(null, "Stop", stopIntent).build())
      .setDeleteIntent(stopIntent)
    if (timeoutMs > 0) {
      builder.setTimeoutAfter(timeoutMs + NOTIFICATION_GRACE_MS)
    }
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
    if (launch != null) {
      val open = PendingIntent.getActivity(context, 1, launch, PendingIntent.FLAG_IMMUTABLE)
      builder.setContentIntent(open)
      // Android 14+ grants this by default only to call and alarm apps. Without it the
      // notification still shows as a heads-up.
      if (manager.canUseFullScreenIntent()) {
        builder.setFullScreenIntent(open, true)
      }
    }
    manager.notify(NOTIFICATION_ID, builder.build())
  }
}

class QcyFindPhoneStopReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    FindPhone.stop(context, "user")
  }
}
