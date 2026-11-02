package com.local.qcynative

import android.app.Activity

/** App lock's only native job. The lock itself and its timing live in JS. */
object QcyAppLock {
  /**
   * Blanks this activity in recent apps. It is not FLAG_SECURE: the owner takes screenshots for
   * debugging. The setting belongs to one activity, so [QcyNativePackage] reapplies it to each new
   * one. No activity means nothing is on screen, and the next one reads the saved flag.
   */
  fun applyRecentsPrivacy(activity: Activity?, hidden: Boolean) {
    if (activity == null) {
      return
    }
    activity.runOnUiThread { activity.setRecentsScreenshotEnabled(!hidden) }
  }
}
