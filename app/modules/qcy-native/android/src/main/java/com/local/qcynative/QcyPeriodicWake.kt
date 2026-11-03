package com.local.qcynative

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.SystemClock

/**
 * Slow wake-up for work JS timers cannot do: they stop while the CPU sleeps. Exact and allowed in
 * Doze: an inexact alarm was held back to Doze maintenance windows, up to 80 min apart in the
 * 2026-11-03 log against a 20 min interval. Doze still spaces these at least 9 min apart, which is
 * under every interval JS asks for. One alarm at a time, the next is armed when this one fires, and
 * only while the service runs.
 */
class QcyPeriodicWake : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    // Zero: cancelled, or a new process whose JS has not asked yet. This alarm outlives the process
    // that set it, and arming it again at no delay would fire every few seconds.
    if (!QcyForegroundService.isRunning || intervalMs <= 0L) {
      return
    }
    // An alarm only keeps the CPU up during onReceive. JS replaces this with its own lock if it
    // has work, and releases it if it has none.
    QcyForegroundService.holdWakeLock(context, TICK_WAKE_LOCK_MS)
    arm(context, intervalMs)
    QcyEvents.emit(QcyEvents.PERIODIC_TICK, emptyMap())
  }

  companion object {
    private const val TICK_WAKE_LOCK_MS = 30_000L

    @Volatile
    private var intervalMs = 0L

    private fun pendingIntent(context: Context): PendingIntent =
      PendingIntent.getBroadcast(
        context,
        0,
        Intent(context, QcyPeriodicWake::class.java),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
      )

    private fun arm(context: Context, delayMs: Long) {
      val alarms = context.getSystemService(AlarmManager::class.java)
      val at = SystemClock.elapsedRealtime() + delayMs
      // USE_EXACT_ALARM is granted at install, but a ROM may still say no: late beats never.
      if (alarms.canScheduleExactAlarms()) {
        alarms.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pendingIntent(context))
      } else {
        alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pendingIntent(context))
      }
    }

    fun start(context: Context, interval: Long) {
      intervalMs = interval
      arm(context, interval)
    }

    /** An alarm that fired with the service down ended the chain, and JS will not ask again. */
    fun resume(context: Context) {
      if (intervalMs > 0L) {
        arm(context, intervalMs)
      }
    }

    fun cancel(context: Context) {
      intervalMs = 0L
      context.getSystemService(AlarmManager::class.java).cancel(pendingIntent(context))
    }
  }
}
