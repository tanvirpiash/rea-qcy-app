package com.local.qcynative

import android.Manifest
import android.app.ForegroundServiceStartNotAllowedException
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import java.lang.ref.WeakReference

/**
 * connectedDevice foreground service. It keeps the process alive and hosts one endless headless JS
 * task in the app's only JS runtime. See docs/work/native-layer.md for why the task is required.
 */
class QcyForegroundService : Service() {
  private val mainHandler = Handler(Looper.getMainLooper())
  private var reactHost: ReactHost? = null
  private var taskContext = WeakReference<ReactContext>(null)
  private var taskId = NO_TASK
  private var foregroundStarted = false

  private val instanceListener = object : ReactInstanceEventListener {
    // Fires for the first load and for every JS reload.
    override fun onReactContextInitialized(context: ReactContext) {
      mainHandler.post { startHeadlessTask(context) }
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    PlatformMonitors.ensureStarted(applicationContext)
  }

  // Also runs for sticky restarts (null intent). A swipe arrives as ACTION_HIDE: on Android 14+ the
  // service keeps running without its notification, so nothing may post it again until a restart.
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_HIDE) {
      if (!foregroundStarted) {
        stopSelf()
        return START_NOT_STICKY
      }
      hidden = true
      return START_STICKY
    }
    if (!foregroundStarted || !hidden) {
      try {
        startForeground(
          NOTIFICATION_ID,
          buildNotification(this),
          ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
        )
        foregroundStarted = true
        hidden = false
      } catch (e: ForegroundServiceStartNotAllowedException) {
        return abortStart(e)
      } catch (e: SecurityException) {
        return abortStart(e)
      }
    }
    if (!isRunning) {
      isRunning = true
      QcyPeriodicWake.resume(this)
      emitState(true, null)
    }
    attachToReact()
    return START_STICKY
  }

  private fun abortStart(error: Exception): Int {
    Log.w(TAG, "startForeground refused", error)
    emitState(false, error.message)
    stopSelf()
    return START_NOT_STICKY
  }

  private fun attachToReact() {
    if (reactHost != null) {
      return
    }
    val host = (application as? ReactApplication)?.reactHost
    if (host == null) {
      Log.w(TAG, "No ReactHost, JS timers will not run in the background")
      return
    }
    reactHost = host
    host.addReactInstanceEventListener(instanceListener)
    // The context exists before its instance while JS loads, and a task started then never reaches
    // JS. start() joins a load already running, and the listener above starts the task.
    val context = host.currentReactContext
    if (context != null && context.hasActiveReactInstance()) {
      startHeadlessTask(context)
    } else {
      // Boot or sticky restart: nothing has loaded JS yet.
      holdWakeLock(this, JS_BOOT_WAKE_LOCK_MS)
      host.start()
    }
  }

  private fun startHeadlessTask(context: ReactContext) {
    if (taskContext.get() === context && taskId != NO_TASK) {
      return
    }
    val config = HeadlessJsTaskConfig(HEADLESS_TASK_KEY, Arguments.createMap(), 0L, true)
    taskId = HeadlessJsTaskContext.getInstance(context).startTask(config)
    taskContext = WeakReference(context)
  }

  override fun onDestroy() {
    QcyPeriodicWake.cancel(this)
    mainHandler.removeCallbacksAndMessages(null)
    reactHost?.removeReactInstanceEventListener(instanceListener)
    reactHost = null
    val context = taskContext.get()
    if (context != null && taskId != NO_TASK) {
      val tasks = HeadlessJsTaskContext.getInstance(context)
      if (tasks.isTaskRunning(taskId)) {
        tasks.finishTask(taskId)
      }
    }
    taskId = NO_TASK
    val wasRunning = isRunning
    markStopped(this)
    if (wasRunning) {
      emitState(false, null)
    }
    super.onDestroy()
  }

  companion object {
    private const val ACTION_HIDE = "com.local.qcynative.HIDE_STATUS"

    /** The user swiped the notification away while the service kept running. */
    @Volatile
    private var hidden = false

    /** JS has reported in this process. Until then a stored "connected" is from an earlier run. */
    @Volatile
    private var statusLive = false

    private const val TAG = "QcyForegroundService"
    private const val CHANNEL_ID = "qcy_connection"
    private const val NOTIFICATION_ID = 7301
    private const val NO_TASK = -1
    private const val JS_BOOT_WAKE_LOCK_MS = 30_000L
    private const val HANDOFF_WAKE_LOCK_MS = 10_000L
    const val HEADLESS_TASK_KEY = "QcyBackground"

    @Volatile
    var isRunning = false
      private set

    private var wakeLock: PowerManager.WakeLock? = null
    private var handoffLock: PowerManager.WakeLock? = null

    private fun emitState(running: Boolean, error: String?) {
      QcyEvents.emit(QcyEvents.SERVICE_STATE, mapOf("running" to running, "error" to error))
    }

    /** Android 14 refuses a connectedDevice service without a runtime Bluetooth permission. */
    fun canStart(context: Context): Boolean =
      context.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) ==
        PackageManager.PERMISSION_GRANTED

    /** @throws ForegroundServiceStartNotAllowedException when called from the background. */
    fun start(context: Context) {
      context.startForegroundService(Intent(context, QcyForegroundService::class.java))
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, QcyForegroundService::class.java))
    }

    /** Stores the status from JS and shows it, unless the user swiped the notification away. */
    fun setStatus(context: Context, statusJson: String) {
      QcyPrefs(context).deviceStatus = statusJson
      statusLive = true
      refreshNotification(context)
    }

    // Android has already removed the notification by onDestroy, and isRunning is still true until
    // then. A status update in that gap posts it again with no service behind it, so the two are
    // serialised and the stop has the last word.
    @Synchronized
    private fun refreshNotification(context: Context) {
      if (isRunning && !hidden) {
        context.getSystemService(NotificationManager::class.java)
          .notify(NOTIFICATION_ID, buildNotification(context))
      }
    }

    @Synchronized
    private fun markStopped(context: Context) {
      isRunning = false
      hidden = false
      context.getSystemService(NotificationManager::class.java).cancel(NOTIFICATION_ID)
    }

    /** Timed partial wake lock, for example to finish a sync with the screen off. */
    @Synchronized
    fun holdWakeLock(context: Context, durationMs: Long) {
      val lock = wakeLock ?: context.getSystemService(PowerManager::class.java)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "qcy:background")
        .also {
          it.setReferenceCounted(false)
          wakeLock = it
        }
      lock.acquire(durationMs)
    }

    @Synchronized
    fun releaseWakeLock() {
      wakeLock?.takeIf { it.isHeld }?.release()
    }

    /**
     * Carries an event from a receiver or listener, where Android only keeps the CPU up during the
     * callback, across the hops to JS. JS holds its own lock for the send. Separate from [wakeLock],
     * whose owner may release it at any moment, and it only ever times out.
     */
    @Synchronized
    fun holdHandoffLock(context: Context) {
      if (!isRunning) {
        return
      }
      val lock = handoffLock ?: context.getSystemService(PowerManager::class.java)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "qcy:handoff")
        .also {
          it.setReferenceCounted(false)
          handoffLock = it
        }
      lock.acquire(HANDOFF_WAKE_LOCK_MS)
    }

    private fun buildNotification(context: Context): Notification {
      val manager = context.getSystemService(NotificationManager::class.java)
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL_ID, "Device connection", NotificationManager.IMPORTANCE_LOW)
      )
      val status = DeviceStatus.parse(QcyPrefs(context).deviceStatus, statusLive)
      val builder = Notification.Builder(context, CHANNEL_ID)
        .setSmallIcon(R.drawable.qcy_ic_status)
        .setContentTitle("QCY")
        .setContentText(QcyNotificationViews.statusLine(status))
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setVisibility(Notification.VISIBILITY_PRIVATE)
        .setPublicVersion(QcyNotificationViews.publicVersion(context, CHANNEL_ID, "Connected"))
        .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        .setDeleteIntent(
          PendingIntent.getService(
            context,
            0,
            Intent(context, QcyForegroundService::class.java).setAction(ACTION_HIDE),
            PendingIntent.FLAG_IMMUTABLE
          )
        )
      // Nothing stored yet means nothing to lay out: the plain title and text stand in.
      if (!status.isEmpty) {
        builder
          .setStyle(Notification.DecoratedCustomViewStyle())
          .setCustomContentView(QcyNotificationViews.ongoingCompact(context, status))
          .setCustomBigContentView(QcyNotificationViews.ongoingBig(context, status))
      }
      context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
        builder.setContentIntent(
          PendingIntent.getActivity(context, 0, it, PendingIntent.FLAG_IMMUTABLE)
        )
      }
      return builder.build()
    }
  }
}
