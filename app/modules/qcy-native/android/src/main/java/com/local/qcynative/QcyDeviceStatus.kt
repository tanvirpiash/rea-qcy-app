package com.local.qcynative

import org.json.JSONException
import org.json.JSONObject

/** Mirrors `DeviceStatus` in types.ts. Anything absent there is null here and is not drawn. */
class BatteryLevel(
  val percent: Int,
  val charging: Boolean = false,
  /** Not live: the last value seen, shown as such. */
  val lastSeen: Boolean = false
)

class WatchStatus(
  val name: String,
  val connection: String,
  val battery: BatteryLevel?,
  val steps: Int?,
  val stepGoal: Int?,
  val heartRate: Int?,
  val lastSyncAt: Long?
) {
  val connected get() = connection == DeviceStatus.CONNECTED
  val hasValues get() =
    battery != null || steps != null || heartRate != null || lastSyncAt != null
}

class BudsStatus(
  val name: String,
  val connection: String,
  val colorIndex: Int?,
  val left: BatteryLevel?,
  val right: BatteryLevel?,
  val case: BatteryLevel?,
  val anc: String?,
  val ancModes: List<String>
) {
  val connected get() = connection == DeviceStatus.CONNECTED
  val hasValues get() = left != null || right != null || case != null || anc != null
}

class DeviceStatus(val watch: WatchStatus?, val buds: BudsStatus?) {
  val isEmpty get() = watch == null && buds == null

  companion object {
    const val CONNECTED = "connected"
    const val CONNECTING = "connecting"
    const val DISCONNECTED = "disconnected"

    private val EMPTY = DeviceStatus(null, null)

    /**
     * Stored JSON to a status. With `live` false no JS has reported in this process, so nothing can
     * be connected yet, whatever was stored: all of it is last known, and no button is offered.
     */
    fun parse(json: String?, live: Boolean): DeviceStatus {
      if (json.isNullOrEmpty()) {
        return EMPTY
      }
      return try {
        val root = JSONObject(json)
        DeviceStatus(
          root.optJSONObject("watch")?.let { watch(it, live) },
          root.optJSONObject("buds")?.let { buds(it, live) }
        )
      } catch (e: JSONException) {
        EMPTY
      }
    }

    private fun JSONObject.intOrNull(key: String): Int? =
      if (has(key) && !isNull(key)) optInt(key) else null

    private fun JSONObject.longOrNull(key: String): Long? =
      if (has(key) && !isNull(key)) optLong(key) else null

    private fun JSONObject.stringOrNull(key: String): String? =
      if (has(key) && !isNull(key)) optString(key) else null

    private fun JSONObject.level(key: String, live: Boolean): BatteryLevel? {
      val entry = optJSONObject(key) ?: return null
      val percent = entry.intOrNull("percent") ?: return null
      return BatteryLevel(percent, live && entry.optBoolean("charging", false))
    }

    private fun JSONObject.connection(live: Boolean): String =
      if (live) optString("connection", DISCONNECTED) else DISCONNECTED

    private fun watch(entry: JSONObject, live: Boolean) = WatchStatus(
      entry.optString("name", "Watch"),
      entry.connection(live),
      entry.level("battery", live),
      entry.intOrNull("steps"),
      entry.intOrNull("stepGoal"),
      entry.intOrNull("heartRate"),
      entry.longOrNull("lastSyncAt")
    )

    private fun buds(entry: JSONObject, live: Boolean): BudsStatus {
      val modes = entry.optJSONArray("ancModes")
      val ancModes = ArrayList<String>()
      if (modes != null) {
        for (i in 0 until modes.length()) {
          ancModes.add(modes.optString(i))
        }
      }
      return BudsStatus(
        entry.optString("name", "Buds"),
        entry.connection(live),
        entry.intOrNull("colorIndex"),
        entry.level("left", live),
        entry.level("right", live),
        entry.level("case", live),
        entry.stringOrNull("anc"),
        ancModes
      )
    }
  }
}
