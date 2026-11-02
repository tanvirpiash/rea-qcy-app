package com.local.qcynative

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Handler
import android.os.Looper
import android.util.Log
import kotlin.math.PI
import kotlin.math.sin

/**
 * Plays a looping beep through the buds' Bluetooth audio link at full media volume.
 * This needs no support from the firmware, only a connected A2DP route. The tone is generated,
 * so left or right can be silenced to find one bud.
 *
 * Android keeps one media volume per output, and only the current output can be set. So the volume
 * to put back is stored with its route before the volume goes up, and it is applied only while that
 * route is connected: at the end of the tone, or when the route returns after a lost link or a dead
 * process. Applied anywhere else it would change the speaker and leave the buds at maximum.
 */
object FindBuds {
  private const val TAG = "QcyFindBuds"
  private const val SAMPLE_RATE = 44_100
  private const val AMPLITUDE = 0.7
  private const val BEEP_MS = 160
  private const val GAP_MS = 60
  private const val REST_MS = 400

  /** Android lists a new output slightly before it routes to it. */
  private const val ROUTE_SETTLE_MS = 1_000L
  private val FREQUENCIES_HZ = listOf(2_000.0, 2_700.0, 3_400.0)

  private val mainHandler = Handler(Looper.getMainLooper())
  private var track: AudioTrack? = null
  private var focus: AudioFocusRequest? = null
  private var timeout: Runnable? = null
  private var watching = false

  /** Process-lifetime. Registering also reports the current outputs, so this restores at start. */
  @Synchronized
  fun watchRoutes(context: Context) {
    if (watching) {
      return
    }
    watching = true
    val app = context.applicationContext
    app.getSystemService(AudioManager::class.java).registerAudioDeviceCallback(
      object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>) {
          if (addedDevices.any { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP }) {
            mainHandler.postDelayed({ restoreIfIdle(app) }, ROUTE_SETTLE_MS)
          }
        }

        override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>) {
          if (removedDevices.any { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP }) {
            stopIfRouteLost(app)
          }
        }
      },
      mainHandler
    )
  }

  /** With the route gone the tone would carry on through the phone's speaker. */
  @Synchronized
  private fun stopIfRouteLost(context: Context) {
    if (track != null && !routeConnected(context, QcyPrefs(context).findBudsRoute)) {
      stop(context)
    }
  }

  @Synchronized
  private fun restoreIfIdle(context: Context) {
    if (track == null) {
      restoreVolume(context)
    }
  }

  @Synchronized
  fun hasRoute(context: Context): Boolean = findRoute(context, emptyList()) != null

  /** Returns false when no Bluetooth audio route exists, so the caller can report it. */
  @Synchronized
  fun start(context: Context, way: String, addresses: List<String>, timeoutMs: Long): Boolean {
    val app = context.applicationContext
    stop(app)
    val route = findRoute(app, addresses) ?: return false
    val audio = app.getSystemService(AudioManager::class.java)
    val attributes = AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_MEDIA)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
      .build()
    return try {
      val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(attributes)
        .build()
      audio.requestAudioFocus(request)
      focus = request
      val prefs = QcyPrefs(app)
      // A failed save would strand the volume at maximum, so that case stops here.
      val current = audio.getStreamVolume(AudioManager.STREAM_MUSIC)
      if (!prefs.saveFindBudsVolume(current, route.address)) {
        stop(app)
        return false
      }
      audio.setStreamVolume(
        AudioManager.STREAM_MUSIC,
        audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC),
        0
      )
      val created = createTrack(attributes, way, route)
      track = created
      created.play()
      timeout = Runnable { stop(app) }.also { mainHandler.postDelayed(it, timeoutMs) }
      true
    } catch (e: RuntimeException) {
      Log.w(TAG, "Cannot play the tone", e)
      stop(app)
      false
    }
  }

  @Synchronized
  fun stop(context: Context) {
    val app = context.applicationContext
    timeout?.let(mainHandler::removeCallbacks)
    timeout = null
    track?.run {
      try {
        stop()
      } catch (e: IllegalStateException) {
        Log.w(TAG, "Track was not playing", e)
      }
      release()
    }
    track = null
    restoreVolume(app)
    val audio = app.getSystemService(AudioManager::class.java)
    focus?.let(audio::abandonAudioFocusRequest)
    focus = null
  }

  /** Clears the stored volume once used, and on a refusal too: retrying would only fail again. */
  private fun restoreVolume(context: Context) {
    val prefs = QcyPrefs(context)
    val saved = prefs.findBudsVolume
    if (saved < 0 || !routeConnected(context, prefs.findBudsRoute)) {
      return
    }
    try {
      context.getSystemService(AudioManager::class.java)
        .setStreamVolume(AudioManager.STREAM_MUSIC, saved, 0)
    } catch (e: RuntimeException) {
      Log.w(TAG, "Media volume not restored", e)
    }
    prefs.findBudsVolume = -1
  }

  private fun routes(context: Context): List<AudioDeviceInfo> =
    context.getSystemService(AudioManager::class.java)
      .getDevices(AudioManager.GET_DEVICES_OUTPUTS)
      .filter { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP }

  private fun routeConnected(context: Context, address: String?): Boolean =
    routes(context).any { it.address.equals(address, ignoreCase = true) }

  private fun findRoute(context: Context, addresses: List<String>): AudioDeviceInfo? {
    val available = routes(context)
    return available.firstOrNull { route ->
      addresses.any { it.equals(route.address, ignoreCase = true) }
    } ?: available.firstOrNull()
  }

  private fun createTrack(
    attributes: AudioAttributes,
    way: String,
    route: AudioDeviceInfo
  ): AudioTrack {
    val samples = buildPattern(left = way != "right", right = way != "left")
    val created = AudioTrack.Builder()
      .setAudioAttributes(attributes)
      .setAudioFormat(
        AudioFormat.Builder()
          .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
          .setSampleRate(SAMPLE_RATE)
          .setChannelMask(AudioFormat.CHANNEL_OUT_STEREO)
          .build()
      )
      .setBufferSizeInBytes(samples.size * Short.SIZE_BYTES)
      .setTransferMode(AudioTrack.MODE_STATIC)
      .build()
    created.write(samples, 0, samples.size)
    created.setLoopPoints(0, samples.size / 2, -1)
    created.setPreferredDevice(route)
    return created
  }

  /** Interleaved stereo: three rising beeps, then a rest. */
  private fun buildPattern(left: Boolean, right: Boolean): ShortArray {
    val beepFrames = SAMPLE_RATE * BEEP_MS / 1000
    val gapFrames = SAMPLE_RATE * GAP_MS / 1000
    val restFrames = SAMPLE_RATE * REST_MS / 1000
    val frames = (beepFrames + gapFrames) * FREQUENCIES_HZ.size + restFrames
    val samples = ShortArray(frames * 2)
    FREQUENCIES_HZ.forEachIndexed { index, frequency ->
      val start = index * (beepFrames + gapFrames)
      for (frame in 0 until beepFrames) {
        val edge = minOf(frame, beepFrames - frame, 200) / 200.0
        val wave = sin(2 * PI * frequency * frame / SAMPLE_RATE)
        val value = (wave * edge * AMPLITUDE * Short.MAX_VALUE).toInt().toShort()
        if (left) samples[(start + frame) * 2] = value
        if (right) samples[(start + frame) * 2 + 1] = value
      }
    }
    return samples
  }
}
