package com.local.qcynative

import android.bluetooth.BluetoothA2dp
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothHeadset
import android.bluetooth.BluetoothProfile
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Handler
import android.os.Looper
import android.provider.Telephony
import android.telephony.TelephonyManager
import android.util.Log
import java.util.concurrent.Executors

/**
 * Process-lifetime runtime receivers. These senders run as the phone and bluetooth UIDs, not
 * system, so RECEIVER_NOT_EXPORTED would drop them. All these actions are protected broadcasts, so
 * RECEIVER_EXPORTED cannot be spoofed by other apps. Delivery is gated by the permission state at
 * send time, which means permissions granted after registration take effect immediately. The time
 * broadcasts come from system and are protected too, so they use the same flag as the rest.
 */
object PlatformMonitors {
  private const val TAG = "QcyPlatformMonitors"
  private const val RINGING_NUMBER_WAIT_MS = 500L
  private const val BROADCAST_SMS = "android.permission.BROADCAST_SMS"

  private val mainHandler = Handler(Looper.getMainLooper())
  private val lookups = Executors.newSingleThreadExecutor()
  private var started = false

  private var lastCallState = TelephonyManager.EXTRA_STATE_IDLE
  private var lastCallNumber: String? = null
  private var pendingRinging: Runnable? = null

  @Synchronized
  fun ensureStarted(context: Context) {
    if (started) {
      return
    }
    started = true
    val app = context.applicationContext
    app.registerReceiver(
      phoneReceiver,
      IntentFilter(TelephonyManager.ACTION_PHONE_STATE_CHANGED),
      Context.RECEIVER_EXPORTED
    )
    app.registerReceiver(
      smsReceiver,
      IntentFilter(Telephony.Sms.Intents.SMS_RECEIVED_ACTION),
      BROADCAST_SMS,
      null,
      Context.RECEIVER_EXPORTED
    )
    app.registerReceiver(
      bluetoothReceiver,
      IntentFilter().apply {
        addAction(BluetoothAdapter.ACTION_STATE_CHANGED)
        addAction(BluetoothAdapter.ACTION_DISCOVERY_STARTED)
        addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED)
        addAction(BluetoothDevice.ACTION_BOND_STATE_CHANGED)
        addAction(BluetoothDevice.ACTION_FOUND)
        addAction(BluetoothA2dp.ACTION_CONNECTION_STATE_CHANGED)
        addAction(BluetoothHeadset.ACTION_CONNECTION_STATE_CHANGED)
      },
      Context.RECEIVER_EXPORTED
    )
    app.registerReceiver(
      timeReceiver,
      IntentFilter().apply {
        addAction(Intent.ACTION_TIMEZONE_CHANGED)
        addAction(Intent.ACTION_TIME_CHANGED)
      },
      Context.RECEIVER_EXPORTED
    )
    QcyMedia.watchVolume(app)
    FindPhone.recover(app)
    FindBuds.watchRoutes(app)
  }

  /**
   * ACTION_PHONE_STATE_CHANGED instead of TelephonyCallback, because TelephonyCallback never gives
   * the number. Android sends RINGING twice for a READ_CALL_LOG holder, once with no number, so a
   * numberless RINGING waits briefly for the second broadcast. Every other state also comes twice,
   * so a numberless one keeps the number of the call in progress: otherwise a missed call would
   * reach JS with no number, and each state would be reported again.
   */
  private val phoneReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      val state = intent.getStringExtra(TelephonyManager.EXTRA_STATE) ?: return
      // Before the wait below, which is a delayed handler a sleeping CPU would hold back.
      QcyForegroundService.holdHandoffLock(context)
      @Suppress("DEPRECATION")
      val reported = intent.getStringExtra(TelephonyManager.EXTRA_INCOMING_NUMBER)
      val idle = lastCallState == TelephonyManager.EXTRA_STATE_IDLE
      val number = reported ?: lastCallNumber.takeUnless { idle }
      val app = context.applicationContext
      if (state == TelephonyManager.EXTRA_STATE_RINGING && number == null) {
        if (lastCallState != state && pendingRinging == null) {
          val emitLater = Runnable {
            pendingRinging = null
            emitCall(app, state, null)
          }
          pendingRinging = emitLater
          mainHandler.postDelayed(emitLater, RINGING_NUMBER_WAIT_MS)
        }
        return
      }
      pendingRinging?.let(mainHandler::removeCallbacks)
      pendingRinging = null
      // Checked after the wait above is cancelled: a call that ended inside it must not ring later.
      val repeatedIdle = idle && state == TelephonyManager.EXTRA_STATE_IDLE
      if (!repeatedIdle && (state != lastCallState || number != lastCallNumber)) {
        emitCall(app, state, number)
      }
    }
  }

  private fun emitCall(context: Context, state: String, number: String?) {
    val wasRinging = lastCallState == TelephonyManager.EXTRA_STATE_RINGING
    lastCallState = state
    lastCallNumber = number
    val name = when (state) {
      TelephonyManager.EXTRA_STATE_RINGING -> "ringing"
      TelephonyManager.EXTRA_STATE_OFFHOOK -> "offhook"
      else -> "idle"
    }
    val time = System.currentTimeMillis().toDouble()
    lookups.execute {
      QcyEvents.emit(
        QcyEvents.CALL_STATE,
        mapOf(
          "state" to name,
          "number" to number,
          "contactName" to lookupContactName(context, number)?.let(::filterEmoji),
          "wasRinging" to wasRinging,
          "time" to time
        )
      )
    }
  }

  private val smsReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      // A PDU Android cannot parse is a null entry in this array, or an exception.
      val messages = try {
        Telephony.Sms.Intents.getMessagesFromIntent(intent)?.filterNotNull().orEmpty()
      } catch (e: RuntimeException) {
        Log.w(TAG, "Unreadable SMS", e)
        emptyList()
      }
      if (messages.isEmpty()) {
        return
      }
      val body = messages.joinToString("") { it.displayMessageBody.orEmpty() }
      val number = messages.last().displayOriginatingAddress
      val app = context.applicationContext
      val time = System.currentTimeMillis().toDouble()
      QcyForegroundService.holdHandoffLock(app)
      lookups.execute {
        QcyEvents.emit(
          QcyEvents.SMS,
          mapOf(
            "number" to number,
            "contactName" to lookupContactName(app, number)?.let(::filterEmoji),
            "body" to filterEmoji(body),
            "time" to time
          )
        )
      }
    }
  }

  private val bluetoothReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      val device = intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
      when (intent.action) {
        BluetoothAdapter.ACTION_STATE_CHANGED -> {
          val state = intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR)
          QcyEvents.emit(
            QcyEvents.ADAPTER_STATE,
            mapOf("state" to ClassicBluetooth.adapterStateName(state))
          )
          if (state == BluetoothAdapter.STATE_ON || state == BluetoothAdapter.STATE_OFF) {
            QcyBudsNearby.onAdapterChanged(context)
          }
        }
        BluetoothAdapter.ACTION_DISCOVERY_STARTED ->
          QcyEvents.emit(QcyEvents.DISCOVERY_STATE, mapOf("discovering" to true))
        BluetoothAdapter.ACTION_DISCOVERY_FINISHED ->
          QcyEvents.emit(QcyEvents.DISCOVERY_STATE, mapOf("discovering" to false))
        BluetoothDevice.ACTION_BOND_STATE_CHANGED -> if (device != null) {
          QcyEvents.emit(
            QcyEvents.BOND_STATE,
            mapOf(
              "address" to device.address,
              "state" to ClassicBluetooth.bondStateName(
                intent.getIntExtra(BluetoothDevice.EXTRA_BOND_STATE, BluetoothDevice.BOND_NONE)
              ),
              "previousState" to ClassicBluetooth.bondStateName(
                intent.getIntExtra(
                  BluetoothDevice.EXTRA_PREVIOUS_BOND_STATE,
                  BluetoothDevice.BOND_NONE
                )
              )
            )
          )
        }
        // Delivered with BLUETOOTH_SCAN alone, while reading the name needs BLUETOOTH_CONNECT.
        BluetoothDevice.ACTION_FOUND -> if (device != null) {
          try {
            QcyEvents.emit(QcyEvents.CLASSIC_FOUND, ClassicBluetooth.describe(device))
          } catch (e: SecurityException) {
            Log.w(TAG, "Found device not described", e)
          }
        }
        BluetoothA2dp.ACTION_CONNECTION_STATE_CHANGED -> emitProfile("a2dp", device, intent)
        BluetoothHeadset.ACTION_CONNECTION_STATE_CHANGED -> emitProfile("hfp", device, intent)
      }
    }
  }

  /** One change can send both actions, so JS debounces and does not care which arrived. */
  private val timeReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      QcyEvents.emit(QcyEvents.TIME_CHANGED, emptyMap())
    }
  }

  private fun emitProfile(profile: String, device: BluetoothDevice?, intent: Intent) {
    if (device == null) {
      return
    }
    val state = intent.getIntExtra(BluetoothProfile.EXTRA_STATE, BluetoothProfile.STATE_DISCONNECTED)
    val previous = intent.getIntExtra(
      BluetoothProfile.EXTRA_PREVIOUS_STATE,
      BluetoothProfile.STATE_DISCONNECTED
    )
    QcyEvents.emit(
      QcyEvents.PROFILE_STATE,
      mapOf(
        "profile" to profile,
        "address" to device.address,
        "state" to ClassicBluetooth.profileStateName(state),
        "previousState" to ClassicBluetooth.profileStateName(previous)
      )
    )
  }
}
