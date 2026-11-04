package com.local.qcynative

import android.app.ForegroundServiceStartNotAllowedException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

/**
 * Restarts the service after a reboot or an app update, and restores the buds scan: neither a
 * reboot nor an update leaves a PendingIntent scan registered. Both broadcasts allow a background
 * start of the connectedDevice type, including on Android 15, which only restricts dataSync,
 * camera, mediaPlayback, phoneCall, mediaProjection and microphone.
 */
class QcyBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Intent.ACTION_BOOT_COMPLETED &&
      intent.action != Intent.ACTION_MY_PACKAGE_REPLACED
    ) {
      return
    }
    // Independent of "start with the phone": none of this needs the service.
    PlatformMonitors.ensureStarted(context)
    QcyBudsNearby.sync(context)
    val prefs = QcyPrefs(context)
    if (!prefs.autoStart || prefs.boundDevice == null || !QcyForegroundService.canStart(context)) {
      return
    }
    try {
      QcyForegroundService.start(context)
    } catch (e: ForegroundServiceStartNotAllowedException) {
      Log.w("QcyBootReceiver", "Service start refused", e)
    }
  }
}
