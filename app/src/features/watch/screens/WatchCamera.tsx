import { CameraView, type CameraType, useCameraPermissions } from "expo-camera";
import { Image } from "expo-image";
import { Asset } from "expo-media-library";
import { usePathname, useRouter } from "expo-router";
import { Camera, SwitchCamera, X } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { AppState, Pressable, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EmptyState, Screen, Text, toast } from "../../../components";
import { DeviceGate } from "../../devices/DeviceLink";
import { openAppInfo } from "../../me/permissionActions";
import { getDeviceManager } from "../../../devices";
import { goBack } from "../../../lib/goBack";
import { haptic } from "../../../lib/haptics";
import { withTimeout } from "../../../lib/withTimeout";
import { useLockStore } from "../../../store/lock";
import { useWatchStore } from "../../../store";
import { GUTTER, ICON_STROKE, iconSize, MIN_TAP, motion, radius, space } from "../../../theme";
import { CAMERA_CLOSE, CAMERA_SHOOT, cameraRequestToOpen } from "../cameraRequest";
import { useWatchOnline } from "../session";

const ROUTE = "/watch/camera";
const PHOTO_DEADLINE_MS = 15_000;

/** Outlives this component: a new activity remounts it, and must not reopen an old request. */
let handledSeq: number | undefined;

/**
 * Mounted once at the root: the watch can open the camera from anywhere in the app. Behind the app
 * lock a request waits, and the latest one decides on unlock, so a close cancels it.
 */
export function WatchCameraOpener() {
  const router = useRouter();
  const pathname = usePathname();
  const seq = useWatchStore((s) => s.camera?.seq);
  const locked = useLockStore((s) => s.phase !== "unlocked");
  useEffect(() => {
    const step = cameraRequestToOpen(useWatchStore.getState().camera, handledSeq, locked);
    handledSeq = step.handledSeq;
    if (step.open && pathname !== ROUTE) router.push(ROUTE);
    // Runs per request and on unlock, not per navigation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq, locked]);
  return null;
}

/** No permission needed: on Android 14 an app may add its own photos to the gallery. */
async function saveToGallery(uri: string): Promise<void> {
  await Asset.create(uri);
}

export function WatchCamera() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const online = useWatchOnline();
  const [permission, requestPermission, readPermission] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const [facing, setFacing] = useState<CameraType>("back");
  const [last, setLast] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const shooting = useRef(false);
  const flash = useSharedValue(0);
  const flashStyle = useAnimatedStyle(() => ({ opacity: flash.get() }));
  const seq = useWatchStore((s) => s.camera?.seq);
  const firstSeq = useRef(seq);
  /** Set once the watch has been up here, so a drop can say what happened. */
  const [dropped, setDropped] = useState(false);
  const wasOnline = useRef(online);
  // The camera stops under the app lock: the preview would run unseen, and the session with it.
  const locked = useLockStore((s) => s.phase !== "unlocked");

  useEffect(() => {
    if (locked) setReady(false);
  }, [locked]);

  const shoot = async () => {
    if (!ready || locked || shooting.current) return;
    shooting.current = true;
    flash.set(
      withSequence(withTiming(0.8, { duration: 60 }), withTiming(0, { duration: motion.fast })),
    );
    try {
      const take = camera.current?.takePictureAsync();
      const photo = take && (await withTimeout(take, PHOTO_DEADLINE_MS));
      if (photo) {
        setLast(photo.uri);
        haptic.success();
        await saveToGallery(photo.uri);
      }
    } catch {
      toast("The photo was not saved");
    } finally {
      shooting.current = false;
    }
  };

  // The latest closure: the watch's request must reach the camera as it is now.
  const onRequest = useRef(shoot);
  useEffect(() => {
    onRequest.current = shoot;
  });

  useEffect(() => {
    const request = useWatchStore.getState().camera;
    if (seq === firstSeq.current || !request) return;
    if (request.instruction === CAMERA_SHOOT) void onRequest.current();
    else if (request.instruction === CAMERA_CLOSE) goBack(router);
    // `router` is stable for this screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq]);

  useEffect(() => {
    if (!online) return;
    const setMode = (on: boolean) =>
      getDeviceManager()
        .then((manager) => manager.watch?.setCameraMode(on))
        .catch(() => {});
    void setMode(true);
    return () => void setMode(false);
  }, [online]);

  useEffect(() => {
    if (wasOnline.current && !online) {
      setDropped(true);
      // The preview unmounts with the connection, and fires ready again when it returns.
      setReady(false);
    }
    wasOnline.current = online;
  }, [online]);

  useEffect(() => {
    if (online && permission?.status === "undetermined") void requestPermission();
  }, [online, permission?.status, requestPermission]);

  // Back from app info, where a refusal Android remembers can only be undone.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void readPermission();
    });
    return () => subscription.remove();
  }, [readPermission]);

  if (!online) {
    return (
      <Screen title="Camera remote" back>
        <DeviceGate
          kind="watch"
          icon={Camera}
          note={
            dropped
              ? "The watch disconnected. The camera comes back here when it reconnects."
              : "The camera remote needs the watch."
          }
        />
      </Screen>
    );
  }

  if (!permission?.granted) {
    // Android will not show the prompt again: only app info can change this.
    const blocked = permission?.canAskAgain === false;
    return (
      <Screen title="Camera remote" back>
        <EmptyState
          icon={Camera}
          title="Camera access needed"
          message="Allow the camera to take photos from your watch."
          actionLabel={blocked ? "Open app info" : "Allow camera"}
          onAction={() => void (blocked ? openAppInfo() : requestPermission())}
        />
      </Screen>
    );
  }

  const roundButton = {
    width: MIN_TAP + 8,
    height: MIN_TAP + 8,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.5)",
  } as const;

  return (
    <View style={{ flex: 1, backgroundColor: "#000000" }}>
      {locked ? (
        <View style={{ flex: 1 }} />
      ) : (
        <CameraView
          ref={camera}
          style={{ flex: 1 }}
          facing={facing}
          onCameraReady={() => setReady(true)}
        />
      )}
      <Animated.View
        pointerEvents="none"
        style={[{ position: "absolute", inset: 0, backgroundColor: "#FFFFFF" }, flashStyle]}
      />
      <View
        style={{
          position: "absolute",
          top: insets.top + space.sm,
          left: GUTTER,
          right: GUTTER,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close camera"
          onPress={() => goBack(router)}
          style={roundButton}
        >
          <X size={iconSize.lg} color="#FFFFFF" strokeWidth={ICON_STROKE} />
        </Pressable>
        <Text variant="label" style={{ color: "#FFFFFF" }}>
          Press the shutter on your watch
        </Text>
      </View>
      <View
        style={{
          position: "absolute",
          bottom: insets.bottom + space.xxl,
          left: GUTTER,
          right: GUTTER,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <View style={[roundButton, { overflow: "hidden" }]}>
          {last && <Image source={{ uri: last }} style={{ width: 56, height: 56 }} />}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Take photo"
          onPress={() => void shoot()}
          style={{
            width: 76,
            height: 76,
            borderRadius: radius.pill,
            borderWidth: 4,
            borderColor: "#FFFFFF",
            backgroundColor: "rgba(255,255,255,0.3)",
          }}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Switch camera"
          onPress={() => setFacing((f) => (f === "back" ? "front" : "back"))}
          style={roundButton}
        >
          <SwitchCamera size={iconSize.lg} color="#FFFFFF" strokeWidth={ICON_STROKE} />
        </Pressable>
      </View>
    </View>
  );
}
