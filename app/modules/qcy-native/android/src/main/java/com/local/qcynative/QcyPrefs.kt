package com.local.qcynative

import android.content.Context
import android.content.SharedPreferences

/** Settings native code needs while no JS runtime is loaded (boot, listener rebind). */
class QcyPrefs(context: Context) {
  private val prefs: SharedPreferences =
    context.applicationContext.getSharedPreferences("qcy_native", Context.MODE_PRIVATE)

  var boundDevice: String?
    get() = prefs.getString(KEY_BOUND_DEVICE, null)
    set(value) = prefs.edit().putString(KEY_BOUND_DEVICE, value).apply()

  var autoStart: Boolean
    get() = prefs.getBoolean(KEY_AUTO_START, false)
    set(value) = prefs.edit().putBoolean(KEY_AUTO_START, value).apply()

  /** The typed status from JS, as JSON, so a boot start can draw it before JS loads. */
  var deviceStatus: String?
    get() = prefs.getString(KEY_DEVICE_STATUS, null)
    set(value) = prefs.edit().putString(KEY_DEVICE_STATUS, value).apply()

  var forwardingEnabled: Boolean
    get() = prefs.getBoolean(KEY_FORWARDING, false)
    set(value) = prefs.edit().putBoolean(KEY_FORWARDING, value).apply()

  var allowOthers: Boolean
    get() = prefs.getBoolean(KEY_ALLOW_OTHERS, false)
    set(value) = prefs.edit().putBoolean(KEY_ALLOW_OTHERS, value).apply()

  var allowlist: Set<String>
    get() = prefs.getStringSet(KEY_ALLOWLIST, null) ?: emptySet()
    set(value) = prefs.edit().putStringSet(KEY_ALLOWLIST, HashSet(value)).apply()

  var budsReadyEnabled: Boolean
    get() = prefs.getBoolean(KEY_BUDS_READY, false)
    set(value) = prefs.edit().putBoolean(KEY_BUDS_READY, value).apply()

  var budsAddress: String?
    get() = prefs.getString(KEY_BUDS_ADDRESS, null)
    set(value) = prefs.edit().putString(KEY_BUDS_ADDRESS, value).apply()

  var budsClassicMac: String?
    get() = prefs.getString(KEY_BUDS_CLASSIC, null)
    set(value) = prefs.edit().putString(KEY_BUDS_CLASSIC, value).apply()

  /** Last valid case percent from an advert, 0 when never seen. */
  var budsLastCaseLevel: Int
    get() = prefs.getInt(KEY_BUDS_CASE_LEVEL, 0)
    set(value) = prefs.edit().putInt(KEY_BUDS_CASE_LEVEL, value).apply()

  /** Elapsed-realtime milliseconds, kept here because adverts can arrive to a fresh process. */
  var budsLastSeenAt: Long
    get() = prefs.getLong(KEY_BUDS_SEEN, 0L)
    set(value) = prefs.edit().putLong(KEY_BUDS_SEEN, value).apply()

  var budsReadyAt: Long
    get() = prefs.getLong(KEY_BUDS_READY_AT, 0L)
    set(value) = prefs.edit().putLong(KEY_BUDS_READY_AT, value).apply()

  /** The alarm volume to put back after a ring, -1 when none. Outlives a killed process. */
  val findPhoneVolume: Int
    get() = prefs.getInt(KEY_FIND_PHONE_VOLUME, -1)

  /** Written to disk before the volume goes up. False when that failed. */
  fun saveFindPhoneVolume(volume: Int): Boolean =
    prefs.edit().putInt(KEY_FIND_PHONE_VOLUME, volume).commit()

  fun clearFindPhoneVolume() {
    prefs.edit().remove(KEY_FIND_PHONE_VOLUME).apply()
  }

  /** The media volume to put back after a tone, -1 when none. Applies to [findBudsRoute] only. */
  var findBudsVolume: Int
    get() = prefs.getInt(KEY_FIND_BUDS_VOLUME, -1)
    set(value) = prefs.edit().putInt(KEY_FIND_BUDS_VOLUME, value).apply()

  val findBudsRoute: String?
    get() = prefs.getString(KEY_FIND_BUDS_ROUTE, null)

  /** Written to disk before the volume goes up. False when that failed. */
  fun saveFindBudsVolume(volume: Int, route: String?): Boolean =
    prefs.edit()
      .putInt(KEY_FIND_BUDS_VOLUME, volume)
      .putString(KEY_FIND_BUDS_ROUTE, route)
      .commit()

  /** Read before the first render, so the route under the lock never shows. */
  val appLockEnabled: Boolean
    get() = prefs.getBoolean(KEY_APP_LOCK, false)

  val appLockAfter: String?
    get() = prefs.getString(KEY_APP_LOCK_AFTER, null)

  /** On disk when this returns: a kill right after turning the lock on must not lose it. */
  fun saveAppLock(enabled: Boolean, lockAfter: String): Boolean =
    prefs.edit()
      .putBoolean(KEY_APP_LOCK, enabled)
      .putString(KEY_APP_LOCK_AFTER, lockAfter)
      .commit()

  private companion object {
    const val KEY_APP_LOCK = "appLockEnabled"
    const val KEY_APP_LOCK_AFTER = "appLockAfter"
    const val KEY_FIND_PHONE_VOLUME = "findPhoneVolume"
    const val KEY_FIND_BUDS_VOLUME = "findBudsVolume"
    const val KEY_FIND_BUDS_ROUTE = "findBudsRoute"
    const val KEY_BOUND_DEVICE = "boundDevice"
    const val KEY_AUTO_START = "autoStart"
    const val KEY_DEVICE_STATUS = "deviceStatus"
    const val KEY_FORWARDING = "forwardingEnabled"
    const val KEY_ALLOW_OTHERS = "allowOthers"
    const val KEY_ALLOWLIST = "allowlist"
    const val KEY_BUDS_READY = "budsReadyEnabled"
    const val KEY_BUDS_ADDRESS = "budsAddress"
    const val KEY_BUDS_CLASSIC = "budsClassicMac"
    const val KEY_BUDS_SEEN = "budsLastSeenAt"
    const val KEY_BUDS_CASE_LEVEL = "budsLastCaseLevel"
    const val KEY_BUDS_READY_AT = "budsReadyAt"
  }
}
