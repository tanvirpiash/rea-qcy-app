const {
  AndroidConfig,
  withAndroidColorsNight,
  withAndroidManifest,
} = require("expo/config-plugins");

const PERMISSIONS = [
  "android.permission.FOREGROUND_SERVICE",
  "android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE",
  "android.permission.POST_NOTIFICATIONS",
  "android.permission.WAKE_LOCK",
  "android.permission.RECEIVE_BOOT_COMPLETED",
  "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
  "android.permission.BLUETOOTH_CONNECT",
  "android.permission.READ_PHONE_STATE",
  "android.permission.READ_CALL_LOG",
  "android.permission.ANSWER_PHONE_CALLS",
  "android.permission.READ_CONTACTS",
  "android.permission.RECEIVE_SMS",
  "android.permission.SEND_SMS",
  "android.permission.VIBRATE",
  "android.permission.USE_FULL_SCREEN_INTENT",
  // Granted at install, unlike SCHEDULE_EXACT_ALARM. The periodic wake needs exact timing: Doze
  // held the inexact one back for up to 80 min (2026-11-03 log).
  "android.permission.USE_EXACT_ALARM",
];

const SCAN_PERMISSION = "android.permission.BLUETOOTH_SCAN";

// All carry a maxSdkVersion below 34 where they merge in, so they are dead at minSdk 34.
const REMOVED_PERMISSIONS = [
  "android.permission.BLUETOOTH",
  "android.permission.BLUETOOTH_ADMIN",
  "android.permission.READ_EXTERNAL_STORAGE",
  "android.permission.WRITE_EXTERNAL_STORAGE",
];

// RxAndroidBle declares these for old Android through the -sdk-23 tag, which `blockedPermissions`
// does not reach. BLUETOOTH_SCAN with neverForLocation is all it needs here: it reads that flag at
// runtime and then neither checks these permissions nor the location setting.
const REMOVED_SDK_23_PERMISSIONS = [
  "android.permission.ACCESS_COARSE_LOCATION",
  "android.permission.ACCESS_FINE_LOCATION",
];

const PREFIX = "com.local.qcynative.";

// `backgroundColor` in app.json is the light window colour, and nothing splits it by theme. An
// activity recreated with the process alive shows this frame before React paints.
const DARK_WINDOW_BACKGROUND = "#0B0D10";

function setDarkWindowBackground(colors) {
  return AndroidConfig.Colors.assignColorValue(colors, {
    name: "activityBackground",
    value: DARK_WINDOW_BACKGROUND,
  });
}

function setPermissions(manifest) {
  const managed = new Set([...PERMISSIONS, SCAN_PERMISSION, ...REMOVED_PERMISSIONS]);
  const existing = manifest["uses-permission"] ?? [];
  manifest["uses-permission"] = [
    ...existing.filter((entry) => !managed.has(entry.$["android:name"])),
    ...PERMISSIONS.map((name) => ({ $: { "android:name": name } })),
    {
      $: {
        "android:name": SCAN_PERMISSION,
        "android:usesPermissionFlags": "neverForLocation",
      },
    },
    ...REMOVED_PERMISSIONS.map((name) => ({
      $: { "android:name": name, "tools:node": "remove" },
    })),
  ];
  manifest["uses-permission-sdk-23"] = REMOVED_SDK_23_PERMISSIONS.map((name) => ({
    $: { "android:name": name, "tools:node": "remove" },
  }));
}

function intent(action, category) {
  const filter = { action: [{ $: { "android:name": action } }] };
  if (category) {
    filter.category = [{ $: { "android:name": category } }];
  }
  return filter;
}

// Lets the toggles screen list launchable apps without QUERY_ALL_PACKAGES.
function addLauncherQuery(manifest) {
  const action = "android.intent.action.MAIN";
  const category = "android.intent.category.LAUNCHER";
  const queries = manifest.queries ?? [];
  const present = queries.some((query) =>
    query.intent?.some(
      (entry) =>
        entry.action?.[0]?.$["android:name"] === action &&
        entry.category?.[0]?.$["android:name"] === category,
    ),
  );
  if (!present) {
    queries.push({ intent: [intent(action, category)] });
  }
  manifest.queries = queries;
}

function replaceComponents(application, tag, components) {
  const names = new Set(components.map((component) => component.$["android:name"]));
  application[tag] = [
    ...(application[tag] ?? []).filter((entry) => !names.has(entry.$["android:name"])),
    ...components,
  ];
}

function addComponents(application) {
  replaceComponents(application, "service", [
    {
      $: {
        "android:name": `${PREFIX}QcyForegroundService`,
        "android:exported": "false",
        "android:foregroundServiceType": "connectedDevice",
        "android:stopWithTask": "false",
      },
    },
    {
      $: {
        "android:name": `${PREFIX}QcyNotificationListener`,
        "android:label": "@string/app_name",
        "android:exported": "true",
        "android:permission": "android.permission.BIND_NOTIFICATION_LISTENER_SERVICE",
      },
      "intent-filter": [intent("android.service.notification.NotificationListenerService")],
    },
  ]);
  replaceComponents(application, "receiver", [
    {
      $: { "android:name": `${PREFIX}QcyBootReceiver`, "android:exported": "false" },
      "intent-filter": [
        intent("android.intent.action.BOOT_COMPLETED"),
        intent("android.intent.action.MY_PACKAGE_REPLACED"),
      ],
    },
    {
      // Exported because the Bluetooth process sends this. The action is a protected broadcast, so
      // no other app can, and the receiver ignores any other action.
      $: { "android:name": `${PREFIX}QcyBluetoothLinkReceiver`, "android:exported": "true" },
      "intent-filter": [intent("android.bluetooth.device.action.ACL_CONNECTED")],
    },
    {
      $: { "android:name": `${PREFIX}QcyFindPhoneStopReceiver`, "android:exported": "false" },
    },
    {
      $: { "android:name": `${PREFIX}QcyPeriodicWake`, "android:exported": "false" },
    },
    {
      $: { "android:name": `${PREFIX}QcyBudsReadyReceiver`, "android:exported": "false" },
    },
    {
      $: {
        "android:name": `${PREFIX}QcyNotificationActionReceiver`,
        "android:exported": "false",
      },
    },
  ]);
}

module.exports = function withQcyNative(config) {
  const withManifest = withAndroidManifest(config, (next) => {
    const androidManifest = next.modResults;
    AndroidConfig.Manifest.ensureToolsAvailable(androidManifest);
    setPermissions(androidManifest.manifest);
    addLauncherQuery(androidManifest.manifest);
    addComponents(AndroidConfig.Manifest.getMainApplicationOrThrow(androidManifest));
    return next;
  });
  return withAndroidColorsNight(withManifest, (next) => {
    next.modResults = setDarkWindowBackground(next.modResults);
    return next;
  });
};
module.exports.setDarkWindowBackground = setDarkWindowBackground;
