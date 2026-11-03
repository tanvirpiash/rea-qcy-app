package com.local.qcynative

import android.Manifest
import android.app.ForegroundServiceStartNotAllowedException
import android.content.ActivityNotFoundException
import android.app.UiModeManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.net.Uri
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.telecom.TelecomManager
import android.telephony.SmsManager
import android.util.Base64
import com.facebook.react.bridge.ReactContext
import com.facebook.react.modules.appearance.AppearanceModule
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream

class QcyNativeModule : Module() {
  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

  private val eventSink = QcyEvents.Sink { name, body -> sendEvent(name, body) }

  private fun requirePermission(permission: String) {
    if (context.checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED) {
      throw CodedException("ERR_PERMISSION", "$permission is not granted", null)
    }
  }

  private fun launch(intent: Intent) {
    val activity = appContext.currentActivity
    if (activity != null) {
      activity.startActivity(intent)
    } else {
      context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
  }

  private fun packageUri() = Uri.parse("package:${context.packageName}")

  /**
   * React Native tells JS of a light/dark change only from `onConfigurationChanged`, which a new
   * activity never gets. The JS runtime outlives the activity here (the connection service keeps
   * the process), so a screen closed in dark mode at night and opened in the day stayed dark until
   * the theme was changed by hand. Asking the module to compare on every return emits the change,
   * and keeps its own last-sent value true so the next real switch is not swallowed either.
   */
  private fun resyncAppearance() {
    val activity = appContext.currentActivity ?: return
    (appContext.reactContext as? ReactContext)
      ?.getNativeModule(AppearanceModule::class.java)
      ?.onConfigurationChanged(activity)
  }

  private fun launchableIntent() =
    Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)

  override fun definition() = ModuleDefinition {
    Name("QcyNative")

    Events(QcyEvents.ALL)

    OnCreate {
      QcyEvents.attach(eventSink)
      PlatformMonitors.ensureStarted(context)
      QcyBudsReady.linkUp = false
      QcyBudsReady.sync(context)
    }

    // Nothing else retries a scan that could not start: permission granted after launch, a failed
    // scan. Does nothing while the scan is up.
    OnActivityEntersForeground {
      QcyBudsReady.sync(context)
      resyncAppearance()
    }

    OnDestroy {
      QcyEvents.detach(eventSink)
    }

    QcyEvents.ALL.forEach { event ->
      OnStartObserving(event) { QcyEvents.setObserved(event, true) }
      OnStopObserving(event) { QcyEvents.setObserved(event, false) }
    }

    // Foreground service

    AsyncFunction("startForegroundService") { statusJson: String ->
      if (!QcyForegroundService.canStart(context)) {
        throw CodedException("ERR_PERMISSION", "BLUETOOTH_CONNECT is not granted", null)
      }
      QcyForegroundService.setStatus(context, statusJson)
      try {
        QcyForegroundService.start(context)
      } catch (e: ForegroundServiceStartNotAllowedException) {
        throw CodedException(
          "ERR_FGS_START_NOT_ALLOWED",
          "Android refused a foreground service start from the background",
          e
        )
      }
    }

    AsyncFunction("stopForegroundService") {
      QcyForegroundService.stop(context)
    }

    Function("isForegroundServiceRunning") {
      QcyForegroundService.isRunning
    }

    AsyncFunction("setForegroundStatus") { statusJson: String ->
      QcyForegroundService.setStatus(context, statusJson)
    }

    Function("getForegroundStatus") {
      QcyPrefs(context).deviceStatus
    }

    AsyncFunction("setBoundDevice") { address: String? ->
      QcyPrefs(context).boundDevice = address
    }

    AsyncFunction("setAutoStartEnabled") { enabled: Boolean ->
      QcyPrefs(context).autoStart = enabled
    }

    Function("getAutoStartConfig") {
      val prefs = QcyPrefs(context)
      mapOf("enabled" to prefs.autoStart, "boundDevice" to prefs.boundDevice)
    }

    AsyncFunction("holdWakeLock") { durationMs: Double ->
      QcyForegroundService.holdWakeLock(context, durationMs.toLong())
    }

    AsyncFunction("releaseWakeLock") {
      QcyForegroundService.releaseWakeLock()
    }

    AsyncFunction("setPeriodicWake") { intervalMs: Double? ->
      if (intervalMs == null) {
        QcyPeriodicWake.cancel(context)
      } else {
        QcyPeriodicWake.start(context, intervalMs.toLong())
      }
    }

    // Buds case

    AsyncFunction("configureBudsReady") { enabled: Boolean, address: String?, classicMac: String? ->
      val prefs = QcyPrefs(context)
      prefs.budsReadyEnabled = enabled
      prefs.budsAddress = address
      prefs.budsClassicMac = classicMac
      QcyBudsReady.sync(context)
    }

    Function("setBudsLinkUp") { up: Boolean ->
      QcyBudsReady.linkUp = up
    }

    AsyncFunction("getBudsAdvertLog") {
      QcyBudsReady.advertLog(context)
    }

    // Appearance

    // Kept by Android per app, so the system splash matches before any of our code runs.
    AsyncFunction("setAppNightMode") { mode: String ->
      val nightMode = when (mode) {
        "dark" -> UiModeManager.MODE_NIGHT_YES
        "light" -> UiModeManager.MODE_NIGHT_NO
        else -> UiModeManager.MODE_NIGHT_AUTO
      }
      context.getSystemService(UiModeManager::class.java).setApplicationNightMode(nightMode)
    }

    // App lock

    Function("getAppLock") {
      val prefs = QcyPrefs(context)
      mapOf("enabled" to prefs.appLockEnabled, "lockAfter" to prefs.appLockAfter)
    }

    AsyncFunction("setAppLock") { enabled: Boolean, lockAfter: String ->
      if (!QcyPrefs(context).saveAppLock(enabled, lockAfter)) {
        throw CodedException("ERR_APP_LOCK_SAVE", "Could not save the app lock setting", null)
      }
      QcyAppLock.applyRecentsPrivacy(appContext.currentActivity, enabled)
    }

    // Counts through deep sleep and ignores the wall clock. JS timers and performance.now do neither.
    Function("elapsedRealtime") {
      SystemClock.elapsedRealtime().toDouble()
    }

    // Notification listener

    Function("isNotificationListenerEnabled") {
      QcyNotificationListener.isEnabled(context)
    }

    AsyncFunction("openAppDetailsSettings") {
      launch(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri()))
    }

    AsyncFunction("rebindNotificationListener") {
      QcyNotificationListener.rebind(context)
    }

    AsyncFunction("setNotificationFilter") { enabled: Boolean, packages: List<String>, allowOthers: Boolean ->
      val prefs = QcyPrefs(context)
      prefs.forwardingEnabled = enabled
      prefs.allowlist = packages.toSet()
      prefs.allowOthers = allowOthers
    }

    AsyncFunction("getInstalledApps") {
      val pm = context.packageManager
      pm.queryIntentActivities(launchableIntent(), 0)
        .distinctBy { it.activityInfo.packageName }
        .filter { it.activityInfo.packageName != context.packageName }
        .map {
          mapOf(
            "package" to it.activityInfo.packageName,
            "label" to it.loadLabel(pm).toString()
          )
        }
        .sortedBy { (it["label"] as String).lowercase() }
    }

    AsyncFunction("getAppIcon") { packageName: String, sizePx: Int ->
      val drawable = try {
        context.packageManager.getApplicationIcon(packageName)
      } catch (e: PackageManager.NameNotFoundException) {
        return@AsyncFunction null
      }
      val bitmap = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888)
      val canvas = Canvas(bitmap)
      drawable.setBounds(0, 0, sizePx, sizePx)
      drawable.draw(canvas)
      val out = ByteArrayOutputStream()
      bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
      bitmap.recycle()
      "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }

    // Calls

    AsyncFunction("endCall") {
      requirePermission(Manifest.permission.ANSWER_PHONE_CALLS)
      @Suppress("DEPRECATION")
      context.getSystemService(TelecomManager::class.java).endCall()
    }

    AsyncFunction("answerCall") {
      requirePermission(Manifest.permission.ANSWER_PHONE_CALLS)
      @Suppress("DEPRECATION")
      context.getSystemService(TelecomManager::class.java).acceptRingingCall()
    }

    // SMS

    AsyncFunction("sendSms") { number: String, text: String ->
      requirePermission(Manifest.permission.SEND_SMS)
      val sms = context.getSystemService(SmsManager::class.java)
      val parts = sms.divideMessage(text)
      if (parts.size > 1) {
        sms.sendMultipartTextMessage(number, null, parts, null, null)
      } else {
        sms.sendTextMessage(number, null, text, null, null)
      }
    }

    // Media

    Function("isMediaPlaying") {
      QcyMedia.isPlaying(context)
    }

    Function("getMediaSession") {
      QcyMedia.info()
    }

    AsyncFunction("mediaCommand") { command: String ->
      QcyMedia.command(context, command)
    }

    Function("getVolume") {
      QcyMedia.volume(context)
    }

    AsyncFunction("setVolume") { volume: Int ->
      QcyMedia.setVolume(context, volume)
    }

    // Classic Bluetooth

    Function("getAdapterState") {
      ClassicBluetooth.adapterState(context)
    }

    AsyncFunction("getBondedDevices") {
      ClassicBluetooth.bondedDevices(context)
    }

    AsyncFunction("getBondState") { address: String ->
      ClassicBluetooth.bondState(context, address)
    }

    AsyncFunction("createBond") { address: String ->
      ClassicBluetooth.createBond(context, address)
    }

    AsyncFunction("removeBond") { address: String ->
      ClassicBluetooth.removeBond(context, address)
    }

    AsyncFunction("connectProfiles") Coroutine { address: String ->
      ClassicBluetooth.connectProfiles(context, address)
    }

    AsyncFunction("disconnectProfiles") Coroutine { address: String ->
      ClassicBluetooth.disconnectProfiles(context, address)
    }

    AsyncFunction("getProfileStates") Coroutine { address: String ->
      ClassicBluetooth.profileStates(context, address)
    }

    AsyncFunction("startClassicDiscovery") {
      ClassicBluetooth.startDiscovery(context)
    }

    AsyncFunction("cancelClassicDiscovery") {
      ClassicBluetooth.cancelDiscovery(context)
    }

    // Battery

    Function("isIgnoringBatteryOptimizations") {
      context.getSystemService(PowerManager::class.java)
        .isIgnoringBatteryOptimizations(context.packageName)
    }

    AsyncFunction("requestIgnoreBatteryOptimizations") {
      launch(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, packageUri()))
    }

    // Some phones (vivo's Funtouch) answer the request above with their own battery page, whose
    // switch never sets the exemption. This list does, through "Don't optimize". False when the
    // phone has no such screen.
    AsyncFunction("openBatteryOptimizationList") {
      try {
        launch(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        true
      } catch (e: ActivityNotFoundException) {
        false
      }
    }

    // Find phone

    AsyncFunction("startFindPhone") { timeoutMs: Double ->
      FindPhone.start(context, timeoutMs.toLong())
    }

    AsyncFunction("stopFindPhone") {
      FindPhone.stop(context, "app")
    }

    Function("isFindPhoneRinging") {
      FindPhone.isRinging()
    }

    // Find buds

    Function("hasBudsAudioRoute") {
      FindBuds.hasRoute(context)
    }

    AsyncFunction("startFindBudsTone") { way: String, addresses: List<String>, timeoutMs: Double ->
      FindBuds.start(context, way, addresses, timeoutMs.toLong())
    }

    AsyncFunction("stopFindBudsTone") {
      FindBuds.stop(context)
    }
  }
}
