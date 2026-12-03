# Android platform features

Static analysis of QCY 4.0.7 (versionCode 717, package `com.qcymall.googleearphonesetup`, minSdk 26, targetSdk 36). Scope: model 47860 (UTE backend) and the QCY Buds ANC.

Paths are relative to `com/qcymall/earphonesetup/`. `QWM` = `v3ui/mamager/QCYWatchManager`.

## Summary for the Expo build

Everything here is Android-only native work. None of it is covered by stock Expo modules apart from camera, location, contacts and notification permission.

| Feature | Original | Expo approach | Native code needed |
| --- | --- | --- | --- |
| App notification forwarding | `NotificationCollectorService` | Local module + config plugin | Yes, Kotlin `NotificationListenerService` |
| Media info and control | Same service, `AudioManager` key events | Same module | Yes |
| Call remind | `PhoneStateListener` in `QWM` | Local module | Yes, `TelephonyCallback` plus `TelecomManager` |
| SMS remind | Runtime `SMS_RECEIVED` receiver | Local module | Yes |
| SMS quick reply | `SmsManager.sendTextMessage` | Local module | Yes |
| Contacts | Cloud list + system picker | `expo-contacts` + local storage | Name lookup needs native if done from a service |
| Keep-alive and reconnect | Plain services, 30 s retry | Connected-device foreground service | Yes |
| Camera remote | CameraX | `expo-camera` | No |
| GPS track | `LocationManager` | `expo-location` + `expo-task-manager` | Foreground service type config only |
| Boot start | None effective | Optional `BOOT_COMPLETED` receiver | Yes, if wanted |
| Find phone | Full-screen activity from background | Foreground-service notification with full-screen intent | Yes |

The notification, phone, SMS, BLE and reconnect pieces must live in one long-running Kotlin service. JS will not be alive when the app is backgrounded, so the service needs direct access to the BLE connection. This is the largest architectural decision in the port.

## Manifest entries that matter

Permissions (keep):

- Bluetooth: `BLUETOOTH`, `BLUETOOTH_ADMIN`, `BLUETOOTH_SCAN` (`neverForLocation`), `BLUETOOTH_CONNECT`
- Location: `ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION`, `ACCESS_BACKGROUND_LOCATION`
- Calls and contacts: `READ_PHONE_STATE`, `READ_CALL_LOG`, `ANSWER_PHONE_CALLS`, `CALL_PHONE`, `READ_CONTACTS`
- SMS: `RECEIVE_SMS`, `SEND_SMS`
- Media and camera: `CAMERA`, `READ_EXTERNAL_STORAGE`, `WRITE_EXTERNAL_STORAGE`, `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`
- System: `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, `POST_NOTIFICATIONS`, `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`, `RECEIVE_BOOT_COMPLETED`, `WAKE_LOCK`, `VIBRATE`, `SYSTEM_ALERT_WINDOW`, `INTERNET`

Drop: push vendor permissions, `EXPAND_STATUS_BAR`, `GET_TASKS`, `MEDIA_CONTENT_CONTROL`, `BLUETOOTH_PRIVILEGED`, `ACTION_NOTIFICATION_LISTENER_SETTINGS` (not a real permission), `ACCESS_LOCATION_EXTRA_COMMANDS`, `CHANGE_WIFI_STATE`.

Add for the rebuild: `FOREGROUND_SERVICE_CONNECTED_DEVICE`, `FOREGROUND_SERVICE_LOCATION`, `USE_FULL_SCREEN_INTENT`. The original declares neither of the first two; its only foreground service is media playback.

`<queries>` lists `com.whatsapp`, `com.facebook.katana`, `jp.naver.line.android`, `com.google.android.gm`, `com.google.android.gms`, `com.google.android.apps.plus`, `com.twitter.android`, `com.tencent.mm`, `com.tencent.mobileqq`, `com.instagram.android`, `com.facebook.orca`, `com.sina.weibo`, `com.google.android.apps.maps`, plus intents for `MAIN` and `VIEW`. The `MAIN` query is what lets the "add other app" list enumerate launchable apps.

## Notification listener

Class: `v3ui/activity/NotificationCollectorService` (extends `NotificationListenerService`, implements `RemoteController.OnClientUpdateListener`).

Manifest:

```xml
<service
    android:label="@string/app_name"
    android:name="...v3ui.activity.NotificationCollectorService"
    android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE"
    android:exported="true">
  <intent-filter>
    <action android:name="android.service.notification.NotificationListenerService"/>
  </intent-filter>
</service>
```

Access check: `SettingUtils.isNotificationListenerEnabled`. Grant path: `android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS`.

`onNotificationPosted` flow:

1. Skip unless master switch SP `notifyMessageSwitch` (`SPKEY_MESSAGENOTIFY_SWITCH`) is on. Skip own package.
2. `com.tencent.mm` only: require a channel id starting `message_channel`.
3. Title and text from `APPNotificationMamager.getNoticeData`: `EXTRA_TITLE` and `EXTRA_TEXT` from `notification.extras`. Packages containing `office.outlook` use a separate reader, `getNotidicationTextForN`.
4. A reflection pass on `contentView.mActions` drops notifications with a `setProgress` action. This hidden-API trick will not port; check `EXTRA_PROGRESS` instead.
5. Strip emoji with `EmojiUtil.filterEmoji` (not for S9, so yes for S7).
6. Look up LitePal `NotificationAppBean` by package.
   - Found, `isNotify`, `appType != 3`, title and text non-empty: `QWM.sendNoticeToBle(title, text, appType, pkg)`.
   - Not found: use the `default.other` row with the same rules. Note `SettingNotificationActivity` adds `default.other` only to its in-memory list, so unless a saved row exists, unknown apps are dropped.

Removal: the service has no `onNotificationRemoved` handler. `sendNoticeRemRemoved` is implemented only for QcWear and is a no-op on UTE.

`toggleNotificationListenerService`: disables and re-enables the component with `PackageManager.setComponentEnabledSetting` to force a rebind. Called when the master switch is turned on and from `WatchBackgroundService.onCreate`.

`V2MainActivity.onResume` calls `startService(NotificationCollectorService)` when listener access exists and `isRunning` is false. `onStartCommand` sets up media sessions.

Listener seeding: `APPNotificationMamager.initManager` loads `res/raw/notification_apps.json`, carries over existing `isNotify` values, deletes rows with `custom = 0`, and saves the list.

### App list (`res/raw/notification_apps.json`)

`appType` is the value passed to the watch. Default `isNotify` is true for apps, false for the two `default.*` rows.

| appPackage | appName | appType | Icon (asset) |
| --- | --- | --- | --- |
| `default.phonecall` | Call reminder | none | `image/watchapp_phonecall.png` |
| `default.sms` | SMS reminder | none | `image/watchapp_sms.png` |
| `com.tencent.mm` | WeChat | 2 | `image/watchapp_weixin.png` |
| `com.tencent.mobileqq` | QQ | 1 | `image/watchapp_qq.png` |
| `com.facebook.katana` | Facebook | 5 | `image/watchapp_facebook.png` |
| `com.twitter.android` | Twitter | 6 | `image/watchapp_twitter.png` |
| `com.whatsapp` | WhatsApp | 7 | `image/watchapp_whatsapp.png` |
| `com.skype.raider` | Skype | 8 | `image/watchapp_skype.png` |
| `jp.naver.line.android` | Line | 11 | `image/watchapp_line.png` |
| `com.linkedin.android` | LinkedIn | 12 | `image/watchapp_linkedin.png` |
| `com.instagram.android` | Instagram | 13 | `image/watchapp_instagram.png` |
| `com.viber.voip` | Viber | 14 | `image/watchapp_viber.png` |
| `com.kakao.talk` | KakaoTalk | 15 | `image/watchapp_kakaotalk.png` |
| `com.vkontakte.android` | VKontakte | 16 | `image/watchapp_vkontakte.png` |
| `com.snapchat.android` | Snapchat | 17 | `image/watchapp_snapchat.png` |
| `com.google.android.gm` | Gmail | 19 | `image/watchapp_gmail.png` |
| `com.tumblr` | TumBlr | 21 | `image/watchapp_tumblr.png` |
| `com.pinterest` | Pinterest | 22 | `image/watchapp_pinterest.png` |
| `com.google.android.youtube` | YouTube | 23 | `image/watchapp_youtube.png` |
| `org.telegram.messenger` | Telegram | 24 | `image/watchapp_telegram.png` |
| `com.zing.zalo` | Zalo | 27 | `image/watchapp_zalo.png` |
| `com.imo.android.imoim` | Imo | 28 | `image/watchapp_imo.png` |

SMS uses type 3 from `QWM` (`sendNoticeToBle(sender, body, 3, "")`). Custom apps get `appType` 4. `default.other` is in the UI list only.

Pre-baked icons live in `assets/image/`, not `res/`.

## Media session control

Publishing phone media to the watch (in `NotificationCollectorService`, needs listener access):

- `MediaSessionManager.addOnActiveSessionsChangedListener` and `getActiveSessions(componentName)`.
- `MediaController.Callback`: `onMetadataChanged` reads title and artist, calls `QWM.setMusicInfo`. `onPlaybackStateChanged` maps `state == 3` (playing) to `QWM.setMusicPlaystatus`.
- Deprecated `RemoteController` is registered too. Skip it.

Controlling phone media from the watch (`UTEWatchManager`, `NotifyType.MUSIC_DEVICE_CONTROL` 9475, `MUSIC_APP_STATUS` 9473):

- `utils/MusicControlUtils` sends paired key events through `AudioManager.dispatchMediaKeyEvent`: keycodes 85 play/pause, 126 play, 127 pause, 88 previous, 87 next.
- `isMusicActivity()` reads `AudioManager.isMusicActive()`. Volume reports via `controlBandMusicVolume`.
- `QWM` also watches `Settings.System.CONTENT_URI` with a `SettingsContentObserver` for volume changes.

Native: `dispatchMediaKeyEvent` needs no special permission, so a thin module is enough.

Earbud playback: `activity/MusicPlayService`, the only real foreground service (`startForeground(2, ...)`, channel `"2"` "MusicPlay", importance 2, `foregroundServiceType="mediaPlayback"`), bound by `v2ui/view/WhiteMusicControlView` for the white-noise and local-music UI.

## Call remind

Set up in `QWM.registerPhoneStateListener`. Runs only with `CALL_PHONE` granted. Uses the deprecated `TelephonyManager.listen(listener, LISTEN_CALL_STATE=32)`. Called at startup, when the feature is enabled, and from the guide wizard.

`MyPhoneStateListener.onCallStateChanged`:

| State | Action |
| --- | --- |
| 1 RINGING, `isCallOpen()` | Name = `SettingUtils.getContactName` (`PhoneLookup`), else the number, else `"来电"`. `filterEmoji`. Post handler message 51 delayed by `SPKEY_CALL_TIMEOUT` when delay is on. If the number is present, `sendPhoneNumber`. |
| 2 OFFHOOK | Cancel message 51, `sendOffHookCommand()` |
| 0 IDLE | Cancel message 51, `sendOffHookCommand()` |

Settings:

- Master flag: `NotificationAppBean` `default.phonecall.isNotify`.
- Delay: SP `SP_DELAY`, `SP_DELAY_TIME` (string seconds, 3 to 30, default 3), `call_timeout_enable`, `call_timeout` (ms).
- BT call: SP `SP_BLE_PHONE`, `QWM.openDeviceBt3`.

Watch-initiated actions:

- Reject: `SettingUtils.endCall` uses `TelecomManager.endCall()` on API 28+, requires `ANSWER_PHONE_CALLS`, deprecated on 29+ but still functional for non-default dialers on the checked targets (verify on a test device).
- Answer: `SettingUtils.answerRingingCall` uses `TelecomManager.acceptRingingCall()`.

Port notes:

- On API 31+ `listen()` still works for call state with `READ_PHONE_STATE`, but `TelephonyCallback.CallStateListener` is the supported path. Neither delivers the number: that needs `READ_CALL_LOG`, which is why it is requested.
- The original's permission list is `ANSWER_PHONE_CALLS`, `READ_CALL_LOG`, `READ_PHONE_STATE`, `CALL_PHONE`, `READ_CONTACTS`. `TelephoneActivity` requests permission groups `SMS`, `CONTACTS`, `PHONE`.

## SMS

Receive: runtime `BroadcastReceiver` in `QWM` (`SMS_BORADCAST` = `android.provider.Telephony.SMS_RECEIVED`), registered by `setSMSNotification(true)` and from the connected branch of `onStatusResult` (`QCYWatchManager.java:2149`), no manifest receiver. It therefore only runs while the process is alive. Concatenates PDU bodies, uses the last sender, maps it to a contact name, filters emoji, then `sendNoticeToBle(sender, body, 3, "")`. Gated by `isSMSOpen()`.

Reply: `QWM.sendSMS(number, text)` from `CustomizeSMSInfo` (`QCYWatchManager.java:2499`, `5948`) using `SmsManager.getDefault().sendTextMessage`. It is triggered by a watch event. Note that `SEND_SMS` is not requested on the Telephone path as a discrete prompt; `permissionGroup("SMS")` covers it.

Quick reply templates: LitePal `QuickReplyBean`, seeded from `R.array.quick_reply`, pushed by `QWM.syncCustomizeSMS`. SP `SP_QUICK_REPLY` toggles the feature; `sendEndCallReplySmsStatus(on)` tells the watch.

The app is not the default SMS handler. SMS permissions are the most restricted on Play, but this app is sideloaded for the owner so that does not apply.

## Contacts

Reads: `READ_CONTACTS` for name lookup and `SelectContactsActivity`.

Storage: **Cloud, not local.** `IContactsService`: `findUserContacts`, `addUserContacts`, `deleteUserContacts`, `findEmergencyContacts`, `addEmergencyContacts`, `deleteEmergencyContacts`. Requires login. Use local storage in the rebuild.

Watch sync: `sendContactsStart`, `deleteAllContact`, `syncSosCallContacts` (first contact only on UTE). Max count comes from the watch via `QCYWatchBean.contactsMaxNum`.

Expo: `expo-contacts` for the picker. Incoming-call name lookup runs in the native service, so it uses `ContactsContract.PhoneLookup` directly.

## Foreground service and background

There is no BLE foreground service in the original.

| Service | Type | Started from | Notes |
| --- | --- | --- | --- |
| `v3ui/activity/WatchBackgroundService` | Plain started service, not exported | `V2MainActivity.onCreate` | Registers EventBus. Handles `EVENT_FINDPHONE` 1034 value 1: launches `FindPhoneNotificationActivity` with `FLAG_ACTIVITY_NEW_TASK`. Runtime receiver for `FindPhoneNotification`, BT adapter and A2DP state (handler bodies are effectively empty). Toggles the listener component if messages are on. |
| `activity/BluetoothDisplayService` | Plain started service, exported | `MyApplication`, `V2MainActivity.onResume`, `AutoDialogActivity` | See below |
| `activity/MusicPlayService` | Foreground `mediaPlayback` | Bound by music UI | Earbud media only |
| `com.yc.pedometer.sdk.BluetoothLeService` | SDK service | UTE SDK | UTEPed family |

Keep-alive therefore depends on three things: the notification listener (the system keeps it bound, which incidentally keeps the process alive), the battery-optimisation exemption, and the OEM guide. Android 8+ background limits will stop the plain services, so `startService` from the background can throw; the code wraps it in `try/catch`.

Rebuild: one foreground service, `foregroundServiceType="connectedDevice"`, ongoing notification, started once a device is bound. On Android 14+ this requires `FOREGROUND_SERVICE_CONNECTED_DEVICE` and a granted Bluetooth permission at start.

## Background reconnect

Logic is in `QWM`, not `WatchBackgroundService`.

- On disconnect status 19 (`UTEWatchManager.onConnecteStateChange(0)`): `reConnectCount < 2` queues handler message 3 after 30000 ms, `reConnectCount++`, clears the command queue.
- On connect status 20: `reConnectCount = 0`, cancel message 3, sync time, query screen duration, and so on.
- Message 3: if the Bluetooth adapter is on and the bean is set and `!isConnected()`, `reconnectWatch(null)`.
- Classic headset state change (`android.bluetooth.headset.profile.action.CONNECTION_STATE_CHANGED`): when the changed device matches `curWatchBean.mac` and classic is connected, reset the counter and queue message 3 after `HONEY_CMD_TIMEOUT` 3000 ms.
- Suppressed during OTA (`isOtaing`).
- `connectWatch` needs `BLUETOOTH_CONNECT` on API 31+.
- `V2MainActivity` and the device fragment also reconnect on resume (see the top-level flow section).

So the original retries only twice, then gives up until a trigger arrives. For a two-device app, prefer `autoConnect=true` GATT with a bounded retry in the foreground service. Bonded classic and BLE share the MAC: the code compares with `contains(curWatchBean.getMac())`.

Unbind also unpairs: `ClassicBtUtil.unPairDevices` with the stored classic address (`SP_BLE_ADDRESS + mac`). This uses the hidden `removeBond`.

## `BluetoothDisplayService` (earbud popup and notification)

Exported service with an intent filter of `BOOT_COMPLETED`, `DATE_CHANGED`, `MEDIA_MOUNTED`, `USER_PRESENT`, `ACTION_TIME_TICK`, `ACTION_POWER_CONNECTED`, `ACTION_POWER_DISCONNECTED`, `NEW_OUTGOING_CALL`, `PHONE_STATE`, `com.caratech.ai.aiservice`. These are broadcasts, so a service intent filter never receives them. Effectively inert.

Only runs when SP `SPKEY_SECONDRUN` is true (`launchBluetoothServer`). `MyApplication.isShowWindow` mirrors `SPKEY_SAVE_SHOW` (default true).

Runtime receiver covers: screen on/off, shutdown, user present, time tick, BT state, A2DP connection state, configuration change, and control actions `ServiceDestroy`, `CloseNotification[2]`, `KeyFuncSetting[2]`, `EQSetting[2]`, `Instructions[2]`, `NotifyMusicControl[2]`, `NotifyANC[2]`, `NotifyPass[2]`.

Behaviour relevant to the buds:

- On A2DP connect, looks up `QCYEarphoneBean` or `Devicebind` by MAC and launches the connect popup (`isWindowPop`, `MyApplication.isShowWindow`; opens the earbud popup through `ActivityUtils.startActivity`).
- Shows a status notification with `RemoteViewManager` carrying ANC and transparency buttons, music, EQ and key shortcuts. Details are in `manager/RemoteViewManager` (not traced further).
- Stores the last location under `<key>longitude`, `<key>latitude` when `SPKEY_BACKGROUND_LOCALATION` is on ("find my earbuds" on `LocalMapActivity`).

Remove from it: MobPush receiver.

Expo: fold A2DP detection into the foreground service with a runtime receiver. Background activity launches are blocked on modern Android, so use a notification. `SYSTEM_ALERT_WINDOW` was used for this popup; do not carry it over unless needed.

## Boot receiver

The app has no working boot handler of its own. `BOOT_COMPLETED` entries in the manifest are: the inert `BluetoothDisplayService` filter, and `androidx.work.impl.background.systemalarm.RescheduleReceiver` (disabled by default, WorkManager internal). `RECEIVE_BOOT_COMPLETED` is declared. After reboot nothing runs until the app is opened or the system rebinds the notification listener.

Rebuild option: a manifest receiver starting the foreground service. On Android 15, `connectedDevice` services may be started from `BOOT_COMPLETED`, while some types such as `mediaPlayback` may not; test on the target phone.

## Find phone

Watch event 1034 reaches `WatchBackgroundService`, which starts the `FindPhoneNotificationActivity` dialog. Ringing is in `manager/RingtoneManager` (not traced here). `phoneFinded()` ends it. From the background, modern Android blocks that activity start, so use a full-screen-intent notification.

## Camera

`WatchCameraActivity`, CameraX `PreviewView`, `ImageCapture`. Permissions per API: 33+ `CAMERA`; 29 to 32 adds `READ_EXTERNAL_STORAGE`; below 29 adds `WRITE_EXTERNAL_STORAGE`. Saved through MediaStore (`saveImageToGallery`).

Protocol: `QWM.setShakeMode(true/false)` on enter and leave. Watch shutter: EventBus 1019. Watch close: 1018.

Expo: `expo-camera` and `expo-media-library`. Works in foreground only.

## GPS track

Sport tracking uses the platform `LocationManager`, not Fused, in two places:

- `utils/gps/SportGPSManager.registerLocation`: `GPS_PROVIDER`, 1000 ms, 0 m.
- `v3ui/utils/LocatTrackUtils`: `Criteria` accuracy fine, prefers GPS then network, 2000 ms, 2 m.

Weather and misc: `utils/Location2Manager`, `Location2Utils`, `LocationUtils`.

Permissions: `v3ui/utils/PermissionExtKt` and `TrackGoogleActivity` request `ACCESS_FINE_LOCATION` then `ACCESS_BACKGROUND_LOCATION` (rc 125) with explain dialogs. No location foreground service exists in the original: tracking in the background relies on the granted background permission plus the process staying alive. Fork A's sport section covers the calculations.

Maps: Google Maps (`TrackGoogleActivity`, `MapGoogleFragment`, `v3ui/mamager/GoogleMapManager`). AMap is declared in the manifest but the Google path is what this flavour uses. API keys are in the manifest `meta-data` (`com.google.android.geo.API_KEY`, `com.amap.api.v2.apikey`).

Expo: `expo-location` with `startLocationUpdatesAsync` and `foregroundService` options, `expo-task-manager`, `react-native-maps`.

GPS ephemeris: `v3ui/mamager/gps/GPSEphemerisManager` is cloud-driven; see `cloud-api.md`. Whether S7 uses it was not established here.

## Permission prompts

Helper: `v3ui/utils/PermissionHelper`. Each sensitive request shows an explain dialog first, then the system prompt, then a "go to app settings" dialog on permanent denial.

| Flow | Permissions | Explain | Denied forever |
| --- | --- | --- | --- |
| Scan and connect | `BLUETOOTH_SCAN`, `BLUETOOTH_CONNECT` (`BLEPermissionUtils`, API 31+), location on older | `location_toolview`, `toolview_scandevice` banners | App settings |
| Notifications | `POST_NOTIFICATIONS` at `V2MainActivity.onCreate`, API 33+ | None | None |
| App notices | Listener access | `watch_notify_permission` | n/a |
| Call remind | Groups SMS, CONTACTS, PHONE | `showCallRemindExplainDialog` | `permission_denied_forever_call` |
| SMS remind | `READ_CONTACTS`, `RECEIVE_SMS` | `showSMSRemindExplainDialog` | `showOpenAppSettingSMSRemindDialog` |
| Contacts | `READ_CONTACTS` | None | `txt_permission_denied_forever_contacts` |
| Camera | See Camera | `showCameraExplainDialog` | `rationale_camera` |
| Location for sport | Fine, then background | `PermissionExtKt` dialogs | App settings |

The first-launch sequence is in the top-level flow section.

## Battery optimisation and background guide

`SettingBackgroundGuideActivity`. Launched from `WatchSetting2Fragment` (`startType=1`), `WatchInfoFragment` and `SportSettingActivity`. With `startType=0`, skip on step 1 jumps to step 6, and `step4_skipbtn` reads `skip`. With `startType=1`, skip finishes the screen, and the button reads `noti_close`.

| Step | View | Action |
| --- | --- | --- |
| 1 | `guide1_layout` | Intro; Setting advances, Skip per `startType` |
| 2 | `guide2_layout` | Instruction only (`watch_pic_guide_1`), both buttons advance |
| 3 | `guide3_layout` | Battery: `android.settings.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` with `package:` URI (`watch_pic_guide_2`) |
| 4 | `guide4_layout` | Feature picker: `call_checkbox`, `app_checkbox`, `sms_checkbox` (SMS row conditionally visible) |
| 5 | `guide5_layout` | Done? Not finished writes `SP_BACKGROUND_GUID_SETTED=false`; Completed writes true and re-registers the phone listener |
| 6 | `guide6_layout` | Permission link card |

Step 4 "Go activating": applies the selections, requests phone/SMS permissions, then opens the notification-listener settings. `onRequestPermissionsResult` continues to that screen and applies `setSMSNotification(isSMSOpen())`.

Check: `utils/BatteryPermissionChecker` wraps `PowerManager.isIgnoringBatteryOptimizations`.

The original `BackgroundSettingActivityV2` is an older equivalent used on the earbud path.

Expo: `expo-intent-launcher` handles the battery exemption and listener settings. Check status needs a small native call. `SettingUtils.jumpStartInterface` (OEM autostart pages, `SettingUtils.java:148`) exists but has no caller in the decompiled `com.qcymall` code, so skip it.

## Risks

- BLE from JS will not survive backgrounding. Plan on a Kotlin service owning the connection.
- `getNotificationText` reflection on `RemoteViews` will not work under hidden-API rules. Use `extras`.
- `TelecomManager.endCall` is deprecated. Test on the target phone.
- `removeBond` is a hidden API.
- Restricted settings on Android 13+: sideloaded apps must have "Allow restricted settings" enabled before notification listener or SMS permissions can be granted. The owner needs to do this once.
- Vendor SDK dependence: UTE (`com.yc.nadalsdk`) and Actions OTA libraries are bundled in the APK; BLE workers cover them.

STATUS: COMPLETE
