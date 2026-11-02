package com.local.qcynative

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.ContactsContract

internal fun lookupContactName(context: Context, number: String?): String? {
  if (number.isNullOrEmpty() ||
    context.checkSelfPermission(Manifest.permission.READ_CONTACTS) !=
    PackageManager.PERMISSION_GRANTED
  ) {
    return null
  }
  val uri = Uri.withAppendedPath(ContactsContract.PhoneLookup.CONTENT_FILTER_URI, Uri.encode(number))
  return try {
    context.contentResolver
      .query(uri, arrayOf(ContactsContract.PhoneLookup.DISPLAY_NAME), null, null, null)
      ?.use { if (it.moveToFirst()) it.getString(0) else null }
  } catch (e: RuntimeException) {
    null
  }
}
