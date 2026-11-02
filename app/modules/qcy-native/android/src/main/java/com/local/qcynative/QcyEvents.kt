package com.local.qcynative

import android.os.SystemClock
import android.util.Log

/**
 * Process-wide event bus. Services and receivers outlive any one JS runtime, so they post here and
 * the module, when there is one, forwards to JS. Events with no JS listener yet are held briefly.
 */
object QcyEvents {
  const val SERVICE_STATE = "serviceState"
  const val NOTIFICATION = "notificationPosted"
  const val CALL_STATE = "callState"
  const val SMS = "smsReceived"
  const val MEDIA = "mediaChanged"
  const val VOLUME = "volumeChanged"
  const val ADAPTER_STATE = "bluetoothAdapterState"
  const val BOND_STATE = "bondStateChanged"
  const val PROFILE_STATE = "profileConnectionState"
  const val CLASSIC_FOUND = "classicDeviceFound"
  const val DISCOVERY_STATE = "classicDiscoveryState"
  const val FIND_PHONE_STOPPED = "findPhoneStopped"
  const val PERIODIC_TICK = "periodicTick"
  const val NOTIFICATION_ACTION = "notificationAction"
  const val TIME_CHANGED = "timeChanged"
  const val BUDS_NEARBY = "budsNearby"
  const val BLUETOOTH_LINK_UP = "bluetoothLinkUp"

  val ALL = arrayOf(
    SERVICE_STATE, NOTIFICATION, CALL_STATE, SMS, MEDIA, VOLUME, ADAPTER_STATE, BOND_STATE,
    PROFILE_STATE, CLASSIC_FOUND, DISCOVERY_STATE, FIND_PHONE_STOPPED, PERIODIC_TICK,
    NOTIFICATION_ACTION, TIME_CHANGED, BUDS_NEARBY, BLUETOOTH_LINK_UP
  )

  fun interface Sink {
    fun deliver(name: String, body: Map<String, Any?>)
  }

  private class Pending(val name: String, val body: Map<String, Any?>, val atMs: Long)

  private const val MAX_PENDING = 100
  private const val MAX_PENDING_AGE_MS = 60_000L

  private val pending = ArrayDeque<Pending>()
  private val observed = HashSet<String>()
  private var sink: Sink? = null

  @Synchronized
  fun attach(newSink: Sink) {
    sink = newSink
    observed.clear()
  }

  @Synchronized
  fun detach(oldSink: Sink) {
    if (sink === oldSink) {
      sink = null
      observed.clear()
    }
  }

  // Delivery happens outside the lock, so it can never block a JS-thread setObserved call.
  fun setObserved(name: String, isObserved: Boolean) {
    val due = ArrayList<Pending>()
    val target = synchronized(this) {
      if (!isObserved) {
        observed.remove(name)
        return
      }
      observed.add(name)
      val now = SystemClock.elapsedRealtime()
      val iterator = pending.iterator()
      while (iterator.hasNext()) {
        val item = iterator.next()
        if (item.name == name) {
          iterator.remove()
          // A stale call or notification is worse than a missing one.
          if (now - item.atMs <= MAX_PENDING_AGE_MS) {
            due.add(item)
          }
        }
      }
      sink
    }
    due.forEach { deliver(target, it.name, it.body) }
  }

  /**
   * Callers are receivers, handlers and executor threads, where a throw ends the whole process. The
   * module can throw here when its runtime is going away during a JS reload, and an event for a
   * runtime that is gone has nobody to reach anyway.
   */
  private fun deliver(target: Sink?, name: String, body: Map<String, Any?>) {
    try {
      target?.deliver(name, body)
    } catch (e: Exception) {
      Log.w("QcyEvents", "Event $name not delivered", e)
    }
  }

  fun emit(name: String, body: Map<String, Any?>) {
    val target = synchronized(this) {
      if (name in observed) {
        sink
      } else {
        if (pending.size >= MAX_PENDING) {
          pending.removeFirst()
        }
        pending.addLast(Pending(name, body, SystemClock.elapsedRealtime()))
        null
      }
    }
    deliver(target, name, body)
  }

  /** For taps and nudges: acted on now or not at all, so this is never held for a later listener. */
  fun emitIfObserved(name: String, body: Map<String, Any?>) {
    val target = synchronized(this) { if (name in observed) sink else null }
    deliver(target, name, body)
  }
}
