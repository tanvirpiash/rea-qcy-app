package com.local.qcynative

import android.content.Context
import android.database.ContentObserver
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaController
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.view.KeyEvent

/** Active media session tracking, which requires notification listener access. */
object QcyMedia {
  private val mainHandler = Handler(Looper.getMainLooper())
  private var appContext: Context? = null
  private var controllers: List<MediaController> = emptyList()
  private var lastEmitted: Map<String, Any?>? = null
  private var lastVolume = -1

  private val sessionsListener = MediaSessionManager.OnActiveSessionsChangedListener { sessions ->
    setControllers(sessions.orEmpty())
  }

  private val controllerCallback = object : MediaController.Callback() {
    override fun onMetadataChanged(metadata: MediaMetadata?) = emitIfChanged()
    override fun onPlaybackStateChanged(state: PlaybackState?) = emitIfChanged()
    override fun onSessionDestroyed() = emitIfChanged()
  }

  fun attach(context: Context) = mainHandler.post {
    appContext = context
    val manager = context.getSystemService(MediaSessionManager::class.java)
    val component = QcyNotificationListener.component(context)
    try {
      manager.removeOnActiveSessionsChangedListener(sessionsListener)
      manager.addOnActiveSessionsChangedListener(sessionsListener, component, mainHandler)
      setControllers(manager.getActiveSessions(component))
    } catch (e: SecurityException) {
      setControllers(emptyList())
    }
  }

  fun detach(context: Context) = mainHandler.post {
    context.getSystemService(MediaSessionManager::class.java)
      .removeOnActiveSessionsChangedListener(sessionsListener)
    setControllers(emptyList())
  }

  private fun setControllers(next: List<MediaController>) {
    controllers.forEach { it.unregisterCallback(controllerCallback) }
    controllers = next
    next.forEach { it.registerCallback(controllerCallback, mainHandler) }
    emitIfChanged()
  }

  /** The session list is in priority order, so prefer the first one that is playing. */
  private fun current(): MediaController? =
    controllers.firstOrNull { it.playbackState?.state == PlaybackState.STATE_PLAYING }
      ?: controllers.firstOrNull()

  fun info(): Map<String, Any?>? {
    val controller = current() ?: return null
    val metadata = controller.metadata
    val state = controller.playbackState
    return mapOf(
      "package" to controller.packageName,
      "title" to metadata?.getString(MediaMetadata.METADATA_KEY_TITLE),
      "artist" to metadata?.getString(MediaMetadata.METADATA_KEY_ARTIST),
      "album" to metadata?.getString(MediaMetadata.METADATA_KEY_ALBUM),
      "durationMs" to metadata?.getLong(MediaMetadata.METADATA_KEY_DURATION)?.toDouble(),
      "playing" to (state?.state == PlaybackState.STATE_PLAYING),
      "positionMs" to state?.position?.toDouble()
    )
  }

  private fun emitIfChanged() {
    val next = info()
    // Position changes constantly and is not a reason to notify the watch.
    if (next?.minus("positionMs") == lastEmitted?.minus("positionMs")) {
      return
    }
    lastEmitted = next
    QcyEvents.emit(QcyEvents.MEDIA, mapOf("session" to next))
  }

  /** Uses the session when there is one, otherwise paired key events like vendor MusicControlUtils. */
  /** Sessions need notification access; isMusicActive also covers apps without one. */
  fun isPlaying(context: Context): Boolean =
    controllers.any { it.playbackState?.state == PlaybackState.STATE_PLAYING } ||
      context.getSystemService(AudioManager::class.java).isMusicActive

  // A session that is playing is the certain target. With nothing playing, the media key lets
  // Android pick the app that played last, which can also restart an app that has stopped.
  fun command(context: Context, command: String) {
    val controls = controllers
      .firstOrNull { it.playbackState?.state == PlaybackState.STATE_PLAYING }
      ?.transportControls
    val keyCode = when (command) {
      "play" -> KeyEvent.KEYCODE_MEDIA_PLAY.also { controls?.play() }
      "pause" -> KeyEvent.KEYCODE_MEDIA_PAUSE.also { controls?.pause() }
      "next" -> KeyEvent.KEYCODE_MEDIA_NEXT.also { controls?.skipToNext() }
      "previous" -> KeyEvent.KEYCODE_MEDIA_PREVIOUS.also { controls?.skipToPrevious() }
      "playPause" -> {
        if (controls != null) {
          if (info()?.get("playing") == true) controls.pause() else controls.play()
        }
        KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
      }
      else -> throw IllegalArgumentException("Unknown media command $command")
    }
    if (controls == null) {
      val audio = context.getSystemService(AudioManager::class.java)
      val now = SystemClock.uptimeMillis()
      audio.dispatchMediaKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_DOWN, keyCode, 0))
      audio.dispatchMediaKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_UP, keyCode, 0))
    }
  }

  fun volume(context: Context): Map<String, Any?> {
    val audio = context.getSystemService(AudioManager::class.java)
    return mapOf(
      "volume" to audio.getStreamVolume(AudioManager.STREAM_MUSIC),
      "max" to audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
    )
  }

  fun setVolume(context: Context, volume: Int) {
    val audio = context.getSystemService(AudioManager::class.java)
    val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
    audio.setStreamVolume(AudioManager.STREAM_MUSIC, volume.coerceIn(0, max), 0)
  }

  /** The vendor app watches Settings.System the same way. */
  fun watchVolume(context: Context) {
    lastVolume = context.getSystemService(AudioManager::class.java)
      .getStreamVolume(AudioManager.STREAM_MUSIC)
    context.contentResolver.registerContentObserver(
      Settings.System.CONTENT_URI,
      true,
      object : ContentObserver(mainHandler) {
        override fun onChange(selfChange: Boolean) {
          val state = volume(context)
          if (state["volume"] != lastVolume) {
            lastVolume = state["volume"] as Int
            QcyEvents.emit(QcyEvents.VOLUME, state)
          }
        }
      }
    )
  }
}
