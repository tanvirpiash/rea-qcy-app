package com.local.qcynative

import android.app.Notification
import android.app.PendingIntent
import android.content.Context
import android.os.SystemClock
import android.text.format.DateFormat
import android.view.View
import android.widget.RemoteViews
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** The levels in a Buds ready notification, all from the advert. */
class BudsReadyLevels(
  val name: String,
  val colorIndex: Int?,
  val left: BatteryLevel?,
  val right: BatteryLevel?,
  val case: BatteryLevel?
)

/**
 * Draws both notifications. SystemUI inflates these in another process, where an unsupported view
 * or method drops the notification, so this stays with the typed RemoteViews setters and the view
 * classes marked as remotable. `addView` always follows `removeAllViews`: a reapply would otherwise
 * add every row a second time.
 */
object QcyNotificationViews {
  private const val HOUR_MS = 60 * 60 * 1000L
  private const val CARD_GAP_DP = 10

  private fun views(context: Context, layout: Int) = RemoteViews(context.packageName, layout)

  /** What a lock screen shows in place of a private notification: no values and no buttons. */
  fun publicVersion(context: Context, channelId: String, text: String): Notification =
    Notification.Builder(context, channelId)
      .setSmallIcon(R.drawable.qcy_ic_status)
      .setContentTitle("QCY")
      .setContentText(text)
      .build()

  private fun RemoteViews.show(id: Int, visible: Boolean) {
    setViewVisibility(id, if (visible) View.VISIBLE else View.GONE)
  }

  /** Product colour order of the capture, the same indices as the advert and the app. */
  private fun budsImage(colorIndex: Int?): Int = when (colorIndex) {
    1 -> R.drawable.qcy_notif_buds_white
    2 -> R.drawable.qcy_notif_buds_green
    3 -> R.drawable.qcy_notif_buds_blue
    else -> R.drawable.qcy_notif_buds_black
  }

  private fun dot(connection: String): Int = when (connection) {
    DeviceStatus.CONNECTED -> R.drawable.qcy_notif_dot_connected
    DeviceStatus.CONNECTING -> R.drawable.qcy_notif_dot_connecting
    else -> R.drawable.qcy_notif_dot_offline
  }

  private fun stateText(connection: String): String = when (connection) {
    DeviceStatus.CONNECTED -> "Connected"
    DeviceStatus.CONNECTING -> "Connecting"
    else -> "Not connected"
  }

  private fun ancLabel(mode: String): String? = when (mode) {
    QcyNotificationActionReceiver.MODE_NOISE -> "Noise cancelling"
    QcyNotificationActionReceiver.MODE_TRANSPARENCY -> "Transparency"
    QcyNotificationActionReceiver.MODE_OFF -> "Off"
    else -> null
  }

  private fun number(value: Int): String = String.format(Locale.ENGLISH, "%,d", value)

  private fun budsLevels(buds: BudsStatus): String = listOfNotNull(
    buds.left?.let { "L ${it.percent}" },
    buds.right?.let { "R ${it.percent}" }
  ).joinToString("  ")

  /** Plain text for places that show no custom view, such as a redacted lock screen. */
  fun statusLine(status: DeviceStatus): String {
    val watch = status.watch?.let { device ->
      when {
        device.battery != null -> "Watch ${device.battery.percent}%"
        else -> "Watch ${stateText(device.connection).lowercase(Locale.ENGLISH)}"
      }
    }
    val buds = status.buds?.let { device ->
      val levels = budsLevels(device)
      if (levels.isEmpty()) {
        "Buds ${stateText(device.connection).lowercase(Locale.ENGLISH)}"
      } else {
        "Buds $levels"
      }
    }
    return listOfNotNull(watch, buds).joinToString(" · ")
  }

  // Ongoing, collapsed

  private fun compactLabel(name: String, connected: Boolean, hasLevel: Boolean): String =
    if (!connected && hasLevel) "$name · last" else name

  private fun compactFallback(connection: String): String = when (connection) {
    DeviceStatus.CONNECTED -> "Connected"
    DeviceStatus.CONNECTING -> "Connecting"
    else -> "Offline"
  }

  fun ongoingCompact(context: Context, status: DeviceStatus): RemoteViews {
    val root = views(context, R.layout.qcy_notif_compact)
    val watch = status.watch
    root.show(R.id.qcy_watch_block, watch != null)
    if (watch != null) {
      val level = watch.battery
      root.setImageViewResource(R.id.qcy_watch_dot, dot(watch.connection))
      root.setTextViewText(
        R.id.qcy_watch_label,
        compactLabel("Watch", watch.connected, level != null)
      )
      root.setTextViewText(
        R.id.qcy_watch_value,
        if (level != null) "${level.percent}%" else compactFallback(watch.connection)
      )
      root.show(R.id.qcy_watch_bolt, level?.charging == true)
    }
    val buds = status.buds
    root.show(R.id.qcy_buds_block, buds != null)
    if (buds != null) {
      val levels = budsLevels(buds)
      root.setImageViewResource(R.id.qcy_buds_image, budsImage(buds.colorIndex))
      root.setImageViewResource(R.id.qcy_buds_dot, dot(buds.connection))
      root.setTextViewText(
        R.id.qcy_buds_label,
        compactLabel("Buds", buds.connected, levels.isNotEmpty())
      )
      root.setTextViewText(
        R.id.qcy_buds_value,
        levels.ifEmpty { compactFallback(buds.connection) }
      )
      root.show(R.id.qcy_buds_bolt, buds.left?.charging == true || buds.right?.charging == true)
    }
    return root
  }

  // Shared rows

  private fun batteryRow(context: Context, label: String, level: BatteryLevel): RemoteViews {
    val row = views(context, R.layout.qcy_notif_bar)
    row.setTextViewText(R.id.qcy_bar_label, label)
    row.setProgressBar(R.id.qcy_bar, 100, level.percent.coerceIn(0, 100), false)
    row.setTextViewText(R.id.qcy_bar_value, "${level.percent}%")
    row.show(R.id.qcy_bar_bolt, level.charging)
    val charging = if (level.charging) ", charging" else ""
    row.setContentDescription(R.id.qcy_bar_row, "$label ${level.percent}%$charging")
    return row
  }

  private fun cell(context: Context, label: String, level: BatteryLevel): RemoteViews {
    val cell = views(context, R.layout.qcy_notif_cell)
    cell.setTextViewText(R.id.qcy_cell_value, "$label ${level.percent}%")
    cell.setProgressBar(R.id.qcy_cell_bar, 100, level.percent.coerceIn(0, 100), false)
    cell.show(R.id.qcy_cell_bolt, level.charging)
    return cell
  }

  private fun RemoteViews.bindHeader(name: String, connection: String, lastKnown: Boolean) {
    setTextViewText(R.id.qcy_card_name, name)
    setImageViewResource(R.id.qcy_card_dot, dot(connection))
    setTextViewText(R.id.qcy_card_state, stateText(connection))
    show(R.id.qcy_card_last_known, lastKnown)
  }

  // Ongoing, expanded

  private fun RemoteViews.bindSteps(steps: Int?, goal: Int?) {
    show(R.id.qcy_steps_row, steps != null)
    if (steps == null) {
      return
    }
    // A goal that is not positive has no bar: coerceIn below would throw on a negative one.
    show(R.id.qcy_steps_bar, goal != null && goal > 0)
    if (goal != null && goal > 0) {
      setProgressBar(R.id.qcy_steps_bar, goal, steps.coerceIn(0, goal), false)
      setTextViewText(R.id.qcy_steps_value, "${number(steps)} / ${number(goal)}")
    } else {
      setTextViewText(R.id.qcy_steps_value, number(steps))
    }
  }

  /** The time of an old sync, which would read oddly as a running clock. */
  private fun syncTime(context: Context, at: Long, now: Long): String {
    val time = if (DateFormat.is24HourFormat(context)) "HH:mm" else "h:mm a"
    val day = SimpleDateFormat("yyyyMMdd", Locale.ENGLISH)
    val sameDay = day.format(Date(at)) == day.format(Date(now))
    val pattern = if (sameDay) time else "MMM d"
    return "Synced ${SimpleDateFormat(pattern, Locale.ENGLISH).format(Date(at))}"
  }

  /**
   * The age has to stay right between updates, which only come on a change. A chronometer counts in
   * the shade by itself, with no timer here and no wake-ups.
   */
  private fun RemoteViews.bindSync(context: Context, lastSyncAt: Long?) {
    show(R.id.qcy_sync_icon, lastSyncAt != null)
    val now = System.currentTimeMillis()
    // Within the hour the chronometer counts; older syncs show a fixed time instead.
    val recentAge = lastSyncAt?.let { (now - it).coerceAtLeast(0L) }?.takeIf { it < HOUR_MS }
    show(R.id.qcy_sync_age, recentAge != null)
    show(R.id.qcy_sync_time, lastSyncAt != null && recentAge == null)
    if (recentAge != null) {
      setChronometer(
        R.id.qcy_sync_age,
        SystemClock.elapsedRealtime() - recentAge,
        "Synced %s ago",
        true
      )
    } else if (lastSyncAt != null) {
      setTextViewText(R.id.qcy_sync_time, syncTime(context, lastSyncAt, now))
    }
  }

  private fun watchCard(context: Context, watch: WatchStatus): RemoteViews {
    val card = views(context, R.layout.qcy_notif_card_watch)
    card.bindHeader(watch.name, watch.connection, !watch.connected && watch.hasValues)
    card.removeAllViews(R.id.qcy_card_bars)
    watch.battery?.let { card.addView(R.id.qcy_card_bars, batteryRow(context, "Battery", it)) }
    card.bindSteps(watch.steps, watch.stepGoal)
    val heart = watch.heartRate
    card.show(R.id.qcy_vitals_row, heart != null || watch.lastSyncAt != null)
    card.show(R.id.qcy_heart_icon, heart != null)
    card.show(R.id.qcy_heart_value, heart != null)
    if (heart != null) {
      card.setTextViewText(R.id.qcy_heart_value, "$heart bpm")
    }
    card.bindSync(context, watch.lastSyncAt)
    return card
  }

  private fun budsCard(context: Context, buds: BudsStatus): RemoteViews {
    val card = views(context, R.layout.qcy_notif_card_buds)
    card.setImageViewResource(R.id.qcy_card_image, budsImage(buds.colorIndex))
    card.bindHeader(buds.name, buds.connection, !buds.connected && buds.hasValues)
    card.removeAllViews(R.id.qcy_card_bars)
    buds.left?.let { card.addView(R.id.qcy_card_bars, batteryRow(context, "Left", it)) }
    buds.right?.let { card.addView(R.id.qcy_card_bars, batteryRow(context, "Right", it)) }
    buds.case?.let { card.addView(R.id.qcy_card_bars, batteryRow(context, "Case", it)) }
    val anc = buds.anc?.let { ancLabel(it) }
    card.show(R.id.qcy_anc_row, anc != null)
    if (anc != null) {
      card.setTextViewText(R.id.qcy_anc_value, anc)
    }
    return card
  }

  private fun pill(
    context: Context,
    label: String,
    description: String,
    selected: Boolean,
    action: PendingIntent
  ): RemoteViews {
    val pill = views(
      context,
      if (selected) R.layout.qcy_notif_pill_on else R.layout.qcy_notif_pill
    )
    pill.setTextViewText(R.id.qcy_pill, label)
    pill.setContentDescription(R.id.qcy_pill, description)
    pill.setOnClickPendingIntent(R.id.qcy_pill, action)
    return pill
  }

  /** The app's own short wording: three or four labels share one row here. */
  private fun ancPillLabel(mode: String): String? =
    if (mode == QcyNotificationActionReceiver.MODE_NOISE) "Noise cancel" else ancLabel(mode)

  /**
   * Pills, not Notification actions: Android shows at most three of those, and Sync would be the
   * one silently dropped. Each is only offered while its device can act on it.
   */
  private fun actions(context: Context, status: DeviceStatus): List<RemoteViews> {
    val pills = ArrayList<RemoteViews>()
    val buds = status.buds
    if (buds != null && buds.connected) {
      for (mode in buds.ancModes) {
        val label = ancPillLabel(mode) ?: continue
        val full = ancLabel(mode) ?: label
        val selected = mode == buds.anc
        val description = if (selected) "$full, on" else full
        val intent = QcyNotificationActionReceiver.ancIntent(context, mode)
        pills.add(pill(context, label, description, selected, intent))
      }
    }
    if (status.watch?.connected == true) {
      val intent = QcyNotificationActionReceiver.syncIntent(context)
      pills.add(pill(context, "Sync", "Sync watch", false, intent))
    }
    return pills
  }

  fun ongoingBig(context: Context, status: DeviceStatus): RemoteViews {
    val root = views(context, R.layout.qcy_notif_big)
    root.removeAllViews(R.id.qcy_cards)
    status.watch?.let { root.addView(R.id.qcy_cards, watchCard(context, it)) }
    status.buds?.let { buds ->
      val card = budsCard(context, buds)
      if (status.watch != null) {
        val gap = (CARD_GAP_DP * context.resources.displayMetrics.density).toInt()
        card.setViewPadding(R.id.qcy_card_root, 0, gap, 0, 0)
      }
      root.addView(R.id.qcy_cards, card)
    }
    val pills = actions(context, status)
    root.removeAllViews(R.id.qcy_actions)
    pills.forEach { root.addView(R.id.qcy_actions, it) }
    root.show(R.id.qcy_actions, pills.isNotEmpty())
    return root
  }

  // Buds ready

  fun readyLine(levels: BudsReadyLevels): String {
    val parts = listOfNotNull(
      levels.left?.let { "Left ${it.percent}%${chargingWord(it)}" },
      levels.right?.let { "Right ${it.percent}%${chargingWord(it)}" },
      levels.case?.let {
        val suffix = if (it.lastSeen) " (last seen)" else chargingWord(it)
        "Case ${it.percent}%$suffix"
      }
    )
    return parts.joinToString(" · ")
  }

  private fun chargingWord(level: BatteryLevel) = if (level.charging) " charging" else ""

  fun readyCompact(context: Context, levels: BudsReadyLevels): RemoteViews {
    val root = views(context, R.layout.qcy_notif_ready_compact)
    root.setImageViewResource(R.id.qcy_ready_image, budsImage(levels.colorIndex))
    root.setTextViewText(R.id.qcy_ready_name, levels.name)
    root.removeAllViews(R.id.qcy_ready_cells)
    levels.left?.let { root.addView(R.id.qcy_ready_cells, cell(context, "L", it)) }
    levels.right?.let { root.addView(R.id.qcy_ready_cells, cell(context, "R", it)) }
    // No room to mark a last seen level here. The expanded view shows it, labelled.
    levels.case?.takeUnless { it.lastSeen }?.let {
      root.addView(R.id.qcy_ready_cells, cell(context, "C", it))
    }
    return root
  }

  fun readyBig(context: Context, levels: BudsReadyLevels): RemoteViews {
    val root = views(context, R.layout.qcy_notif_ready_big)
    root.setImageViewResource(R.id.qcy_ready_image, budsImage(levels.colorIndex))
    root.setTextViewText(R.id.qcy_ready_name, levels.name)
    root.removeAllViews(R.id.qcy_card_bars)
    levels.left?.let { root.addView(R.id.qcy_card_bars, batteryRow(context, "Left", it)) }
    levels.right?.let { root.addView(R.id.qcy_card_bars, batteryRow(context, "Right", it)) }
    levels.case?.let { root.addView(R.id.qcy_card_bars, batteryRow(context, "Case", it)) }
    root.show(R.id.qcy_ready_note, levels.case?.lastSeen == true)
    return root
  }
}
