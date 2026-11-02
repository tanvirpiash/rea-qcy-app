package com.local.qcynative

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Taps on the ongoing notification's buttons. JS owns both devices, so this only tells it. With no
 * JS listening the tap is dropped: applied a minute later it would be a surprise.
 */
class QcyNotificationActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      ACTION_SYNC -> send(mapOf("action" to "sync"))
      ACTION_ANC -> intent.getStringExtra(EXTRA_MODE)?.let {
        send(mapOf("action" to "anc", "mode" to it))
      }
    }
  }

  private fun send(body: Map<String, Any?>) {
    QcyEvents.emitIfObserved(QcyEvents.NOTIFICATION_ACTION, body)
  }

  companion object {
    /** These match `AncMode` in types.ts, the panel's keys. */
    const val MODE_NOISE = "noiseCanceling"
    const val MODE_TRANSPARENCY = "transparency"
    const val MODE_OFF = "normal"

    private const val ACTION_ANC = "com.local.qcynative.NOTIFICATION_ANC"
    private const val ACTION_SYNC = "com.local.qcynative.NOTIFICATION_SYNC"
    private const val EXTRA_MODE = "mode"
    private const val REQUEST_SYNC = 10
    private const val REQUEST_NOISE = 11
    private const val REQUEST_TRANSPARENCY = 12
    private const val REQUEST_OFF = 13

    private fun broadcast(context: Context, request: Int, intent: Intent): PendingIntent =
      PendingIntent.getBroadcast(
        context,
        request,
        intent,
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
      )

    fun syncIntent(context: Context): PendingIntent = broadcast(
      context,
      REQUEST_SYNC,
      Intent(context, QcyNotificationActionReceiver::class.java).setAction(ACTION_SYNC)
    )

    fun ancIntent(context: Context, mode: String): PendingIntent {
      val request = when (mode) {
        MODE_NOISE -> REQUEST_NOISE
        MODE_TRANSPARENCY -> REQUEST_TRANSPARENCY
        else -> REQUEST_OFF
      }
      return broadcast(
        context,
        request,
        Intent(context, QcyNotificationActionReceiver::class.java)
          .setAction(ACTION_ANC)
          .putExtra(EXTRA_MODE, mode)
      )
    }
  }
}
