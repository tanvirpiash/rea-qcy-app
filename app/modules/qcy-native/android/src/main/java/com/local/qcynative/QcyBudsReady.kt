package com.local.qcynative

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.SystemClock
import android.util.Log
import java.io.File

/**
 * "The buds woke up" with the app closed. Android runs a low-power filtered scan and starts this
 * receiver through a PendingIntent, so no service or JS is needed. Buds start advertising when they
 * leave the case or wake, not when the lid opens, so this means adverts after at least 60 s of
 * none. The raw adverts are kept in case they carry more state than we know of.
 */
class QcyBudsReadyReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == QcyBudsReady.ACTION_DISMISSED) {
      QcyBudsReady.onDismissed()
      return
    }
    if (intent.hasExtra(BluetoothLeScanner.EXTRA_ERROR_CODE)) {
      QcyBudsReady.onScanFailed(
        intent.getIntExtra(BluetoothLeScanner.EXTRA_ERROR_CODE, 0)
      )
      return
    }
    val results = intent.getParcelableArrayListExtra(
      BluetoothLeScanner.EXTRA_LIST_SCAN_RESULT,
      ScanResult::class.java
    ) ?: return
    results.forEach { QcyBudsReady.onAdvert(context, it) }
  }
}

/**
 * A Bluetooth off and on ends the scan, and only a process that is running hears about it: the
 * adapter state broadcast does not reach manifest receivers. This one does, and the buds or watch
 * reconnecting is the moment the scan is next needed. It also starts the runtime monitors, which
 * put back a volume that a lost link left at maximum.
 */
class QcyBluetoothLinkReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == BluetoothDevice.ACTION_ACL_CONNECTED) {
      PlatformMonitors.ensureStarted(context)
      QcyBudsReady.sync(context)
      val device = intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
      if (device != null) {
        // A device came into reach: JS can connect now instead of waiting for its next retry.
        QcyForegroundService.holdHandoffLock(context)
        QcyEvents.emitIfObserved(QcyEvents.BLUETOOTH_LINK_UP, mapOf("address" to device.address))
      }
    }
  }
}

object QcyBudsReady {
  const val ACTION_DISMISSED = "com.local.qcynative.BUDS_READY_DISMISSED"
  private const val TAG = "QcyBudsReady"
  private const val COMPANY_ID = 0x521C
  private const val JL_COMPANY_ID = 0x05D6
  private const val JL_IGNORE_LENGTH = 12
  private const val MIN_ADVERT_LENGTH = 20
  private const val MODEL_HIGH = 0x80.toByte()
  private const val MODEL_LOW = 0x72.toByte()
  private const val MASK = 0xFF.toByte()

  private const val CHANNEL_ID = "qcy_buds_ready"
  private const val NOTIFICATION_ID = 7303

  private const val WAKE_GAP_MS = 60_000L
  private const val COOLDOWN_MS = 30_000L
  /** Adverts repeat for as long as the buds are awake, and each nudge starts a connect. */
  private const val NEARBY_GAP_MS = 60_000L
  private const val DISMISS_AFTER_MS = 30_000L
  /** Buds left idle may advertise for a long time: the card must still go away. */
  private const val MAX_SHOWN_MS = 2 * 60_000L

  private const val LOG_FILE = "buds_adverts.log"
  private const val LOG_LINES = 200
  private const val COLOR_BYTE = 3
  private const val COLOR_MASK = 0x0E

  private var scanning = false
  private var scanConfig: String? = null

  /**
   * Set by JS while its GATT link is up. A dead process has no link, so memory is right here, and
   * nor does a new JS runtime or an adapter that went off: those two clear it, since JS may never
   * report the end of a link that died under it.
   */
  @Volatile
  var linkUp = false

  private var shownSince = 0L
  private var lastText: String? = null
  private var lastPostAt = 0L
  private var lastLogged: String? = null
  private var lastNearbyAt = 0L

  private fun scanIntent(context: Context): PendingIntent =
    // Mutable: the system adds the scan results to this intent.
    PendingIntent.getBroadcast(
      context,
      0,
      Intent(context, QcyBudsReadyReceiver::class.java),
      PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )

  private fun scanner(context: Context): BluetoothLeScanner? {
    if (context.checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) !=
      PackageManager.PERMISSION_GRANTED
    ) {
      return null
    }
    val adapter = context.getSystemService(BluetoothManager::class.java)?.adapter ?: return null
    return if (adapter.state == BluetoothAdapter.STATE_ON) adapter.bluetoothLeScanner else null
  }

  /**
   * Brings the scan in line with the stored settings. Safe to call often: it only touches the scan
   * when something changed, since Android throttles apps that start scans repeatedly.
   */
  @Synchronized
  fun sync(context: Context) {
    val app = context.applicationContext
    val prefs = QcyPrefs(app)
    val wanted = prefs.budsReadyEnabled && prefs.budsAddress != null
    val config = "${prefs.budsAddress}|${prefs.budsClassicMac}"
    if (wanted && scanning && config == scanConfig) {
      return
    }
    val scanner = scanner(app)
    if (!wanted || scanner == null) {
      if (scanning && scanner != null) {
        stopScan(scanner, app)
      }
      scanning = false
      if (!wanted) {
        dismiss(app)
      }
      return
    }
    // After a process start this ends the scan the last process left running.
    stopScan(scanner, app)
    val filter = ScanFilter.Builder()
      .setManufacturerData(
        COMPANY_ID,
        byteArrayOf(MODEL_HIGH, MODEL_LOW),
        byteArrayOf(MASK, MASK)
      )
      .build()
    val settings = ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_POWER).build()
    val error = try {
      scanner.startScan(listOf(filter), settings, scanIntent(app))
    } catch (e: RuntimeException) {
      Log.w(TAG, "Scan not started", e)
      -1
    }
    scanning = error == 0
    scanConfig = config
    if (error != 0) {
      Log.w(TAG, "Scan refused: $error")
    }
  }

  // Throws when the adapter went off after the state check, which a receiver cannot survive.
  private fun stopScan(scanner: BluetoothLeScanner, context: Context) {
    try {
      scanner.stopScan(scanIntent(context))
    } catch (e: RuntimeException) {
      Log.w(TAG, "Scan not stopped", e)
    }
  }

  /** Adapter state changes end every scan and every link. */
  @Synchronized
  fun onAdapterChanged(context: Context) {
    linkUp = false
    scanning = false
    sync(context)
  }

  /** The next sync tries again. Not done here: an immediate retry could fail in a loop. */
  @Synchronized
  fun onScanFailed(error: Int) {
    Log.w(TAG, "Scan failed: $error")
    scanning = false
  }

  fun dismiss(context: Context) {
    context.getSystemService(NotificationManager::class.java).cancel(NOTIFICATION_ID)
  }

  private fun macFrom(data: ByteArray, order: IntArray): String =
    order.joinToString(":") { "%02X".format(data[it]) }

  /** Bit 7 charging, bits 0-6 percent, spec 1.2. Null when the side is not available. */
  private fun side(value: Byte): BatteryLevel? {
    val raw = value.toInt() and 0xFF
    val percent = raw and 0x7F
    if (percent !in 1..100) {
      return null
    }
    return BatteryLevel(percent, raw and 0x80 != 0)
  }

  /** Out of the case the level may be missing: the last good one is marked, never passed as live. */
  private fun caseLevel(prefs: QcyPrefs, value: Byte): BatteryLevel? {
    val live = side(value)
    if (live != null) {
      prefs.budsLastCaseLevel = live.percent
      return live
    }
    val last = prefs.budsLastCaseLevel
    return if (last > 0) BatteryLevel(last, lastSeen = true) else null
  }

  /** The app's status knows a colour the owner picked and a renamed name: both beat the advert. */
  private fun readyLevels(
    prefs: QcyPrefs,
    data: ByteArray,
    left: BatteryLevel?,
    right: BatteryLevel?,
    case: BatteryLevel?
  ): BudsReadyLevels {
    val known = DeviceStatus.parse(prefs.deviceStatus, false).buds
    val advertColor = (data[COLOR_BYTE].toInt() and COLOR_MASK) shr 1
    return BudsReadyLevels(
      known?.name ?: "Buds ANC",
      known?.colorIndex ?: advertColor,
      left,
      right,
      case
    )
  }

  private fun record(context: Context, result: ScanResult, data: ByteArray) {
    val bytes = data.joinToString(" ") { "%02X".format(it) }
    if (bytes == lastLogged) {
      return
    }
    lastLogged = bytes
    try {
      val file = File(context.filesDir, LOG_FILE)
      val lines = if (file.exists()) file.readLines() else emptyList()
      val line = "${System.currentTimeMillis()} ${result.rssi} $bytes"
      file.writeText((lines + line).takeLast(LOG_LINES).joinToString("\n", postfix = "\n"))
    } catch (e: java.io.IOException) {
      Log.w(TAG, "Advert log not written", e)
    }
  }

  fun advertLog(context: Context): List<String> {
    val file = File(context.filesDir, LOG_FILE)
    return if (file.exists()) file.readLines() else emptyList()
  }

  @Synchronized
  fun onAdvert(context: Context, result: ScanResult) {
    val record = result.scanRecord ?: return
    val data = record.getManufacturerSpecificData(COMPANY_ID) ?: return
    val jl = record.getManufacturerSpecificData(JL_COMPANY_ID)
    if (data.size < MIN_ADVERT_LENGTH || (jl != null && jl.size >= JL_IGNORE_LENGTH)) {
      return
    }
    val prefs = QcyPrefs(context)
    if (!prefs.budsReadyEnabled) {
      return
    }
    // The BLE address may rotate, so the classic address inside the advert also identifies them.
    val classic = if (data.size > 16) macFrom(data, intArrayOf(12, 11, 13, 16, 15, 14)) else null
    val mine = result.device.address.equals(prefs.budsAddress, ignoreCase = true) ||
      (classic != null && classic.equals(prefs.budsClassicMac, ignoreCase = true))
    if (!mine) {
      return
    }
    record(context, result, data)

    val now = SystemClock.elapsedRealtime()
    // Elapsed time restarts at boot, so a stored value from the future means "long ago".
    val seen = prefs.budsLastSeenAt.takeIf { it <= now } ?: 0L
    val woke = prefs.budsReadyAt.takeIf { it <= now } ?: 0L
    prefs.budsLastSeenAt = now
    if (!linkUp && (lastNearbyAt == 0L || now - lastNearbyAt >= NEARBY_GAP_MS)) {
      lastNearbyAt = now
      QcyForegroundService.holdHandoffLock(context)
      QcyEvents.emitIfObserved(QcyEvents.BUDS_NEARBY, emptyMap())
    }
    val left = side(data[5])
    val right = side(data[6])
    val case = caseLevel(prefs, data[7])
    if (linkUp || (left == null && right == null)) {
      return
    }
    val isWaking = (seen == 0L || now - seen >= WAKE_GAP_MS) &&
      (woke == 0L || now - woke >= COOLDOWN_MS)
    if (isWaking) {
      prefs.budsReadyAt = now
      shownSince = now
    } else if (shownSince == 0L || now - shownSince > MAX_SHOWN_MS) {
      return
    }
    val levels = readyLevels(prefs, data, left, right, case)
    val text = QcyNotificationViews.readyLine(levels)
    // Reposting restarts the dismiss timer: adverts stopping is what lets it run out.
    if (isWaking || text != lastText || now - lastPostAt >= DISMISS_AFTER_MS / 2) {
      lastText = text
      lastPostAt = now
      post(context, levels, text)
    }
  }

  /** A swipe lasts until the buds next wake: later adverts must not post it back. */
  fun onDismissed() {
    shownSince = 0L
  }

  private fun post(context: Context, levels: BudsReadyLevels, text: String) {
    val manager = context.getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL_ID, "Buds ready", NotificationManager.IMPORTANCE_HIGH)
    )
    val open = Intent(Intent.ACTION_VIEW, Uri.parse("qcyapp://buds"))
      .setPackage(context.packageName)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    val notification = Notification.Builder(context, CHANNEL_ID)
      .setSmallIcon(R.drawable.qcy_ic_status)
      .setContentTitle(levels.name)
      .setContentText(text)
      .setStyle(Notification.DecoratedCustomViewStyle())
      .setCustomContentView(QcyNotificationViews.readyCompact(context, levels))
      .setCustomHeadsUpContentView(QcyNotificationViews.readyCompact(context, levels))
      .setCustomBigContentView(QcyNotificationViews.readyBig(context, levels))
      .setCategory(Notification.CATEGORY_STATUS)
      .setVisibility(Notification.VISIBILITY_PRIVATE)
      .setPublicVersion(QcyNotificationViews.publicVersion(context, CHANNEL_ID, "Buds ready"))
      .setOnlyAlertOnce(true)
      .setAutoCancel(true)
      .setTimeoutAfter(DISMISS_AFTER_MS)
      .setDeleteIntent(
        PendingIntent.getBroadcast(
          context,
          3,
          Intent(context, QcyBudsReadyReceiver::class.java).setAction(ACTION_DISMISSED),
          PendingIntent.FLAG_IMMUTABLE
        )
      )
      .setContentIntent(
        PendingIntent.getActivity(
          context,
          2,
          open,
          PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
      )
      .build()
    manager.notify(NOTIFICATION_ID, notification)
  }
}
