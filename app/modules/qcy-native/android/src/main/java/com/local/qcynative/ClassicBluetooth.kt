package com.local.qcynative

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothA2dp
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothHeadset
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.content.Context
import android.content.pm.PackageManager
import expo.modules.kotlin.exception.CodedException
import java.lang.reflect.InvocationTargetException
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Classic bonding and A2DP/HFP for the buds and the watch call side, following vendor ClassicBtUtil.
 * Profile connect and createBond(int) are hidden APIs, so each result says whether the OS allowed
 * the call. On "unavailable" the caller should send the user to system Bluetooth settings.
 */
@SuppressLint("MissingPermission")
object ClassicBluetooth {
  private const val TRANSPORT_BREDR = 1
  private const val PROXY_WAIT_MS = 3_000L
  private const val PROXY_POLL_MS = 50L

  @Volatile
  private var a2dp: BluetoothA2dp? = null

  @Volatile
  private var headset: BluetoothHeadset? = null

  private val proxyListener = object : BluetoothProfile.ServiceListener {
    override fun onServiceConnected(profile: Int, proxy: BluetoothProfile) {
      when (proxy) {
        is BluetoothA2dp -> a2dp = proxy
        is BluetoothHeadset -> headset = proxy
      }
    }

    override fun onServiceDisconnected(profile: Int) {
      when (profile) {
        BluetoothProfile.A2DP -> a2dp = null
        BluetoothProfile.HEADSET -> headset = null
      }
    }
  }

  private fun adapter(context: Context): BluetoothAdapter? =
    context.getSystemService(BluetoothManager::class.java)?.adapter

  private fun requirePermission(context: Context, permission: String) {
    if (context.checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) {
      throw CodedException("ERR_PERMISSION", "$permission is not granted", null)
    }
  }

  private fun device(context: Context, address: String): BluetoothDevice {
    requirePermission(context, Manifest.permission.BLUETOOTH_CONNECT)
    val adapter = adapter(context)
      ?: throw CodedException("ERR_NO_BLUETOOTH", "This phone has no Bluetooth adapter", null)
    val normalised = address.uppercase()
    if (!BluetoothAdapter.checkBluetoothAddress(normalised)) {
      throw CodedException("ERR_BAD_ADDRESS", "Invalid Bluetooth address $address", null)
    }
    return adapter.getRemoteDevice(normalised)
  }

  private suspend fun awaitProxies(context: Context) {
    val adapter = adapter(context) ?: return
    if (a2dp == null) {
      adapter.getProfileProxy(context, proxyListener, BluetoothProfile.A2DP)
    }
    if (headset == null) {
      adapter.getProfileProxy(context, proxyListener, BluetoothProfile.HEADSET)
    }
    withTimeoutOrNull(PROXY_WAIT_MS) {
      while (a2dp == null || headset == null) {
        delay(PROXY_POLL_MS)
      }
    }
  }

  fun adapterState(context: Context): String =
    adapter(context)?.let { adapterStateName(it.state) } ?: "unsupported"

  fun bondedDevices(context: Context): List<Map<String, Any?>> {
    requirePermission(context, Manifest.permission.BLUETOOTH_CONNECT)
    return adapter(context)?.bondedDevices?.map(::describe).orEmpty()
  }

  fun bondState(context: Context, address: String): String =
    bondStateName(device(context, address).bondState)

  /** Reflective createBond(BREDR) as in the vendor app, then the public transport-auto call. */
  fun createBond(context: Context, address: String): Map<String, Any?> {
    val target = device(context, address)
    return try {
      val started = BluetoothDevice::class.java
        .getMethod("createBond", Int::class.javaPrimitiveType)
        .invoke(target, TRANSPORT_BREDR) as Boolean
      mapOf("started" to started, "transport" to "bredr")
    } catch (e: ReflectiveOperationException) {
      mapOf("started" to target.createBond(), "transport" to "auto")
    }
  }

  fun removeBond(context: Context, address: String): String =
    invokeHidden(device(context, address), "removeBond")

  suspend fun connectProfiles(context: Context, address: String): Map<String, Any?> =
    changeProfiles(context, address, "connect")

  suspend fun disconnectProfiles(context: Context, address: String): Map<String, Any?> =
    changeProfiles(context, address, "disconnect")

  private suspend fun changeProfiles(
    context: Context,
    address: String,
    method: String
  ): Map<String, Any?> {
    val target = device(context, address)
    if (target.bondState != BluetoothDevice.BOND_BONDED) {
      throw CodedException("ERR_NOT_BONDED", "$address is not bonded", null)
    }
    awaitProxies(context)
    // HFP first, the vendor order.
    val hfp = headset?.let { invokeHidden(it, method, target) } ?: "unavailable"
    val a2dpResult = a2dp?.let { invokeHidden(it, method, target) } ?: "unavailable"
    return mapOf("hfp" to hfp, "a2dp" to a2dpResult)
  }

  suspend fun profileStates(context: Context, address: String): Map<String, Any?> {
    val target = device(context, address)
    awaitProxies(context)
    return mapOf(
      "hfp" to profileStateName(
        headset?.getConnectionState(target) ?: BluetoothProfile.STATE_DISCONNECTED
      ),
      "a2dp" to profileStateName(
        a2dp?.getConnectionState(target) ?: BluetoothProfile.STATE_DISCONNECTED
      )
    )
  }

  fun startDiscovery(context: Context): Boolean {
    requirePermission(context, Manifest.permission.BLUETOOTH_SCAN)
    return adapter(context)?.startDiscovery() == true
  }

  fun cancelDiscovery(context: Context): Boolean {
    requirePermission(context, Manifest.permission.BLUETOOTH_SCAN)
    return adapter(context)?.cancelDiscovery() == true
  }

  /** Returns requested, rejected (the OS returned false), denied or unavailable (hidden API). */
  private fun invokeHidden(target: Any, name: String, vararg args: BluetoothDevice): String =
    try {
      val parameters = Array(args.size) { BluetoothDevice::class.java }
      val method = target.javaClass.getDeclaredMethod(name, *parameters)
      method.isAccessible = true
      if (method.invoke(target, *args) == false) "rejected" else "requested"
    } catch (e: InvocationTargetException) {
      if (e.targetException is SecurityException) "denied" else "unavailable"
    } catch (e: ReflectiveOperationException) {
      "unavailable"
    } catch (e: SecurityException) {
      "denied"
    }

  fun describe(device: BluetoothDevice): Map<String, Any?> = mapOf(
    "address" to device.address,
    "name" to device.name,
    "bondState" to bondStateName(device.bondState),
    "type" to when (device.type) {
      BluetoothDevice.DEVICE_TYPE_CLASSIC -> "classic"
      BluetoothDevice.DEVICE_TYPE_LE -> "le"
      BluetoothDevice.DEVICE_TYPE_DUAL -> "dual"
      else -> "unknown"
    }
  )

  fun adapterStateName(state: Int): String = when (state) {
    BluetoothAdapter.STATE_ON -> "on"
    BluetoothAdapter.STATE_TURNING_ON -> "turningOn"
    BluetoothAdapter.STATE_TURNING_OFF -> "turningOff"
    else -> "off"
  }

  fun bondStateName(state: Int): String = when (state) {
    BluetoothDevice.BOND_BONDED -> "bonded"
    BluetoothDevice.BOND_BONDING -> "bonding"
    else -> "none"
  }

  fun profileStateName(state: Int): String = when (state) {
    BluetoothProfile.STATE_CONNECTED -> "connected"
    BluetoothProfile.STATE_CONNECTING -> "connecting"
    BluetoothProfile.STATE_DISCONNECTING -> "disconnecting"
    else -> "disconnected"
  }
}
