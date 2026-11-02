package com.local.qcynative

import android.app.Activity
import android.content.Context
import android.os.Bundle
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

/** Found by Expo autolinking from the file name and the `Package` import. */
class QcyNativePackage : Package {
  override fun createReactActivityLifecycleListeners(
    activityContext: Context?
  ): List<ReactActivityLifecycleListener> = listOf(RecentsPrivacyListener())
}

/** Runs before JS loads, so a thumbnail is never taken of a launch that has not read the flag. */
private class RecentsPrivacyListener : ReactActivityLifecycleListener {
  override fun onCreate(activity: Activity?, savedInstanceState: Bundle?) {
    if (activity != null) {
      QcyAppLock.applyRecentsPrivacy(activity, QcyPrefs(activity).appLockEnabled)
    }
  }
}
