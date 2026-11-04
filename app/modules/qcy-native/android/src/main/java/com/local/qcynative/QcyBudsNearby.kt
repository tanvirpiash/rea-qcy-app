package com.local.qcynative

import android.Manifest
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
import android.os.SystemClock
import android.util.Log
import java.io.File

/**
 * "The buds are awake" with the app closed. Android runs a low-power filtered scan and starts this
 * receiver through a PendingIntent, so no service or JS is needed. Buds advertise when they leave
 * the case or wake, and that is the moment to connect. The raw adverts are kept for the debug
 * screen in case they carry more state than we know of.
 */
class QcyBudsNearbyReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.hasExtra(BluetoothLeScanner.EXTRA_ERROR_CODE)) {
      QcyBudsNearby.onScanFailed(
        intent.getIntExtra(BluetoothLeScanner.EXTRA_ERROR_CODE, 0)
      )
      return
    }
    val results = intent.getParcelableArrayListExtra(
      BluetoothLeScanner.EXTRA_LIST_SCAN_RESULT,
      ScanResult::class.java
    ) ?: return
    results.forEach { QcyBudsNearby.onAdvert(context, it) }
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
      QcyBudsNearby.sync(context)
      val device = intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
      if (device != null) {
        // A device came into reach: JS can connect now instead of waiting for its next retry.
        QcyForegroundService.holdHandoffLock(context)
        QcyEvents.emitIfObserved(QcyEvents.BLUETOOTH_LINK_UP, mapOf("address" to device.address))
      }
    }
  }
}

object QcyBudsNearby {
  private const val TAG = "QcyBudsNearby"
  private const val COMPANY_ID = 0x521C
  private const val JL_COMPANY_ID = 0x05D6
  private const val JL_IGNORE_LENGTH = 12
  private const val MIN_ADVERT_LENGTH = 20
  private const val MODEL_HIGH = 0x80.toByte()
  private const val MODEL_LOW = 0x72.toByte()
  private const val MASK = 0xFF.toByte()

  /** Adverts repeat for as long as the buds are awake, and each nudge starts a connect. */
  private const val NEARBY_GAP_MS = 60_000L

  private const val LOG_FILE = "buds_adverts.log"
  private const val LOG_LINES = 200

  private var scanning = false
  private var scanConfig: String? = null

  /**
   * Set by JS while its GATT link is up. A dead process has no link, so memory is right here, and
   * nor does a new JS runtime or an adapter that went off: those two clear it, since JS may never
   * report the end of a link that died under it.
   */
  @Volatile
  var linkUp = false

  private var lastLogged: String? = null
  private var lastNearbyAt = 0L

  private fun scanIntent(context: Context): PendingIntent =
    // Mutable: the system adds the scan results to this intent.
    PendingIntent.getBroadcast(
      context,
      0,
      Intent(context, QcyBudsNearbyReceiver::class.java),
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
   * Scans while buds are bound. Safe to call often: it only touches the scan when something
   * changed, since Android throttles apps that start scans repeatedly.
   */
  @Synchronized
  fun sync(context: Context) {
    val app = context.applicationContext
    val prefs = QcyPrefs(app)
    val wanted = prefs.budsAddress != null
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

  private fun macFrom(data: ByteArray, order: IntArray): String =
    order.joinToString(":") { "%02X".format(data[it]) }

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
    // The BLE address may rotate, so the classic address inside the advert also identifies them.
    val classic = if (data.size > 16) macFrom(data, intArrayOf(12, 11, 13, 16, 15, 14)) else null
    val mine = result.device.address.equals(prefs.budsAddress, ignoreCase = true) ||
      (classic != null && classic.equals(prefs.budsClassicMac, ignoreCase = true))
    if (!mine) {
      return
    }
    record(context, result, data)
    val now = SystemClock.elapsedRealtime()
    if (!linkUp && (lastNearbyAt == 0L || now - lastNearbyAt >= NEARBY_GAP_MS)) {
      lastNearbyAt = now
      QcyForegroundService.holdHandoffLock(context)
      QcyEvents.emitIfObserved(QcyEvents.BUDS_NEARBY, emptyMap())
    }
  }
}
