package com.local.qcynative

import android.app.Notification
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.os.Bundle
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.telecom.TelecomManager

/**
 * Port of the vendor NotificationCollectorService. The vendor filters are kept (own package, WeChat
 * channel, progress, emoji). The vendor has no dedupe (`lastSMS` is dead code), so [Dedupe] and the
 * group-summary skip are additions. Its rule of dropping anything without both a title and text is
 * not kept: only a notification with neither is dropped, and JS picks what stands in for the title.
 * Ongoing notifications stay off the watch. The listener also gives media session access.
 */
class QcyNotificationListener : NotificationListenerService() {
  private val dedupe = Dedupe()

  override fun onListenerConnected() {
    super.onListenerConnected()
    // Android keeps this listener's process alive and restarts it, often with no service or JS.
    PlatformMonitors.ensureStarted(applicationContext)
    QcyBudsNearby.sync(applicationContext)
    QcyMedia.attach(applicationContext)
  }

  override fun onListenerDisconnected() {
    QcyMedia.detach(applicationContext)
    requestRebind(component(applicationContext))
    super.onListenerDisconnected()
  }

  override fun onNotificationPosted(sbn: StatusBarNotification) {
    val prefs = QcyPrefs(this)
    val pkg = sbn.packageName
    if (!prefs.forwardingEnabled || pkg == packageName) {
      return
    }
    if (pkg !in prefs.allowlist && !prefs.allowOthers) {
      return
    }
    val notification = sbn.notification
    if (pkg == WECHAT && notification.channelId?.startsWith("message_channel") != true) {
      return
    }
    if (notification.flags and Notification.FLAG_GROUP_SUMMARY != 0 ||
      hasProgress(notification.extras) ||
      isSilentOngoing(sbn)
    ) {
      return
    }
    val title = filterEmoji(notification.extras.text(Notification.EXTRA_TITLE))
    val text = filterEmoji(readBody(notification.extras, pkg))
    if ((title.isEmpty() && text.isEmpty()) || dedupe.isDuplicate(sbn, title, text)) {
      return
    }
    QcyForegroundService.holdHandoffLock(this)
    QcyEvents.emit(
      QcyEvents.NOTIFICATION,
      mapOf(
        "package" to pkg,
        "title" to title,
        "text" to text,
        "appLabel" to if (title.isEmpty()) appLabel(pkg) else null,
        "time" to sbn.postTime.toDouble(),
        "key" to sbn.key
      )
    )
  }

  /**
   * Navigation, media and timers post ongoing notifications that must not buzz the watch. A ringing
   * VoIP call is the exception, unless it is a phone call: those reach the watch by `callState`,
   * which honours the call switch and the delay, and a copy from here would ring it twice.
   */
  private fun isSilentOngoing(sbn: StatusBarNotification): Boolean =
    sbn.isOngoing &&
      (sbn.notification.category != Notification.CATEGORY_CALL || isPhoneCall(sbn.packageName))

  private fun isPhoneCall(pkg: String): Boolean {
    val telecom = getSystemService(TelecomManager::class.java)
    if (pkg == telecom.defaultDialerPackage || pkg == telecom.systemDialerPackage) {
      return true
    }
    // Some phones post the call from a separate in-call package, which neither name covers.
    return try {
      telecom.isInManagedCall
    } catch (e: SecurityException) {
      false
    }
  }

  /** Null when the app is not visible to this one, which needs a launcher entry. */
  private fun appLabel(pkg: String): String? = try {
    val info = packageManager.getApplicationInfo(pkg, 0)
    filterEmoji(packageManager.getApplicationLabel(info).toString()).ifEmpty { null }
  } catch (e: PackageManager.NameNotFoundException) {
    null
  }

  private fun hasProgress(extras: Bundle): Boolean =
    extras.getInt(Notification.EXTRA_PROGRESS_MAX, 0) > 0 ||
      extras.getBoolean(Notification.EXTRA_PROGRESS_INDETERMINATE, false)

  private fun readBody(extras: Bundle, pkg: String): String {
    if (pkg.contains("office.outlook")) {
      val lines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)
      if (!lines.isNullOrEmpty()) {
        return lines.joinToString("\n")
      }
    }
    return extras.text(Notification.EXTRA_TEXT)
  }

  private fun Bundle.text(key: String): String = getCharSequence(key)?.toString().orEmpty()

  /** Drops reposts of one notification, and the same message posted under a second key. */
  private class Dedupe {
    private val seen = LinkedHashMap<String, Long>()

    @Synchronized
    fun isDuplicate(sbn: StatusBarNotification, title: String, text: String): Boolean {
      val now = System.currentTimeMillis()
      val content = "$title\u0000$text"
      val sameKey = "k|${sbn.key}|$content"
      val sameContent = "c|${sbn.packageName}|$content"
      val duplicate = isRecent(sameKey, now, REPOST_WINDOW_MS) ||
        isRecent(sameContent, now, CROSS_KEY_WINDOW_MS)
      seen[sameKey] = now
      seen[sameContent] = now
      while (seen.size > MAX_ENTRIES) {
        seen.remove(seen.keys.first())
      }
      return duplicate
    }

    private fun isRecent(key: String, now: Long, windowMs: Long): Boolean =
      seen[key]?.let { now - it < windowMs } == true

    private companion object {
      const val REPOST_WINDOW_MS = 60_000L
      const val CROSS_KEY_WINDOW_MS = 2_000L
      const val MAX_ENTRIES = 128
    }
  }

  companion object {
    private const val WECHAT = "com.tencent.mm"

    fun component(context: Context) = ComponentName(context, QcyNotificationListener::class.java)

    fun isEnabled(context: Context): Boolean {
      val enabled = Settings.Secure.getString(
        context.contentResolver,
        "enabled_notification_listeners"
      ) ?: return false
      val own = component(context)
      return enabled.split(':').any { ComponentName.unflattenFromString(it) == own }
    }

    fun rebind(context: Context) {
      requestRebind(component(context))
    }
  }
}
