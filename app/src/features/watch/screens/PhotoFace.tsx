import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { useNavigation, useRouter } from "expo-router";
import { ImagePlus, Trash2, Watch } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { getRepos } from "../../../db";
import { useCustomDials } from "../../../db/hooks";
import {
  Button,
  confirm,
  Notice,
  Screen,
  Skeleton,
  SwitchRow,
  Text,
  toast,
  toastOnFailure,
  Section,
  SectionTitle,
} from "../../../components";
import { DeviceGate } from "../../devices/DeviceLink";
import { goBack } from "../../../lib/goBack";
import { haptic } from "../../../lib/haptics";
import { useNow } from "../../../lib/useNow";
import { useSettingsStore } from "../../../store";
import { ICON_STROKE, iconSize, radius, space, useTheme } from "../../../theme";
import { refreshFaces, runFaceJob, useFaceStore } from "../faces";
import { clockText } from "../format";
import { forgetPhoto, isRoundScreen, keepPhoto, renderPhotoFace } from "../photoFace";
import { useWatchOnline } from "../session";
import { ConnectionBanner } from "../ui";

const PREVIEW = 240;
/** How much darker "Dim" makes the photo. */
const DIM = 0.4;
/** The preview shows the time, which must move with the clock and not with this screen's data. */
const CLOCK_TICK_MS = 30_000;

export function PhotoFace() {
  const router = useRouter();
  const navigation = useNavigation();
  const { colors } = useTheme();
  const online = useWatchOnline();
  const loadFailed = useFaceStore((s) => s.loadFailed);
  const is24h = useSettingsStore((s) => s.clock24h);
  const clock = useNow(CLOCK_TICK_MS);
  const params = useFaceStore((s) => s.params);
  const job = useFaceStore((s) => s.job);
  const saved = useCustomDials();
  const [uri, setUri] = useState<string | null>(null);
  const [dim, setDim] = useState(false);
  useEffect(() => {
    if (online && !params) void refreshFaces();
  }, [online, params]);

  const pick = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 1,
    });
    if (!result.canceled && result.assets[0]) setUri(result.assets[0].uri);
  };

  const choose = () => toastOnFailure(pick(), "Could not open your photos");

  const send = async () => {
    if (!uri || !params) return;
    const source = uri;
    const ok = await runFaceJob(
      "photo",
      "Your photo",
      () => renderPhotoFace(source, params, dim ? DIM : 0),
      (client, pixels, onProgress) =>
        client.installImageFace(pixels, params.width, params.height, onProgress),
    );
    if (!ok) {
      haptic.warning();
      return;
    }
    haptic.success();
    const known = saved?.some((d) => d.imageUri === source);
    try {
      if (!known) await (await getRepos()).customDials.add(await keepPhoto(source));
    } catch {
      toast("The face is on your watch, but the photo was not saved here");
    }
    // A transfer takes minutes and the user may have left: back would then pop some other screen.
    if (navigation.isFocused()) goBack(router);
  };

  const removeSaved = async (id: number, imageUri: string) => {
    const yes = await confirm({
      title: "Remove this photo?",
      message: "It is removed from this list. A face on the watch stays.",
      confirmLabel: "Remove",
      destructive: true,
    });
    if (!yes) return;
    try {
      await (await getRepos()).customDials.remove(id);
    } catch {
      toast("Could not remove that photo");
      return;
    }
    forgetPhoto(imageUri);
    if (uri === imageUri) setUri(null);
  };

  const busy = job?.phase === "downloading" || job?.phase === "sending";
  const sendingLabel =
    job?.phase === "sending"
      ? `Sending to watch ${Math.round(job.progress * 100)}%`
      : "Preparing your photo";
  const round = params ? isRoundScreen(params) : true;
  const now = new Date(clock);
  return (
    <Screen title="Your photo" back>
      <ConnectionBanner offlineNote="You can get a photo ready now. Sending needs the watch." />
      <View style={{ alignItems: "center", gap: space.sm }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={uri ? "Choose another photo" : "Choose a photo"}
          onPress={choose}
          style={{
            width: PREVIEW,
            height: PREVIEW,
            borderRadius: round ? radius.pill : radius.inner,
            overflow: "hidden",
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors.surface,
          }}
        >
          {uri ? (
            <>
              <Image
                source={{ uri }}
                style={{ position: "absolute", inset: 0 }}
                contentFit="cover"
              />
              {dim && (
                <View
                  style={{
                    position: "absolute",
                    inset: 0,
                    backgroundColor: `rgba(0,0,0,${DIM})`,
                  }}
                />
              )}
              <Text variant="title" numeric style={{ color: "#FFFFFF" }}>
                {clockText(now.getHours(), now.getMinutes(), is24h)}
              </Text>
            </>
          ) : (
            <ImagePlus size={iconSize.xxl} color={colors.textMuted} strokeWidth={ICON_STROKE} />
          )}
        </Pressable>
        <Text variant="label" tone="muted" style={{ textAlign: "center" }}>
          Preview only. The watch draws its own clock over your photo.
        </Text>
      </View>
      <Section>
        <SwitchRow
          title="Dim photo"
          subtitle="Keeps the clock easy to read"
          value={dim}
          onChange={setDim}
        />
      </Section>
      {online && !params && !loadFailed && <Skeleton height={20} width={200} />}
      {online && !params && loadFailed && (
        <Notice
          messages={["The watch did not say what size it needs."]}
          actionLabel="Try again"
          onAction={() => void refreshFaces()}
        />
      )}
      {params && (
        <Text variant="label" tone="muted" numeric style={{ textAlign: "center" }}>
          Sized to your watch: {params.width} x {params.height}
        </Text>
      )}
      <Button
        label={uri ? "Change photo" : "Choose a photo"}
        variant={uri ? "secondary" : "primary"}
        onPress={choose}
      />
      {uri && (
        <DeviceGate kind="watch" icon={Watch} note="Sending needs the watch." compact>
          <Button
            label={job?.key === "photo" && busy ? sendingLabel : "Send to watch"}
            busy={job?.key === "photo" && busy}
            disabled={!params || busy}
            onPress={() => void send()}
          />
        </DeviceGate>
      )}
      {job?.key === "photo" && job.phase === "failed" && (
        <Text tone="danger" accessibilityLiveRegion="polite">
          {job.failure}
        </Text>
      )}
      {!!saved?.length && (
        <View style={{ gap: space.md }}>
          <SectionTitle>Earlier photos</SectionTitle>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={{ flexDirection: "row", gap: space.md }}>
              {saved.map((dial) => (
                <View key={dial.id} style={{ gap: space.xs, alignItems: "center" }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Use this photo"
                    onPress={() => setUri(dial.imageUri)}
                  >
                    <Image
                      source={{ uri: dial.imageUri }}
                      style={{ width: 88, height: 88, borderRadius: radius.pill }}
                      contentFit="cover"
                    />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Remove this photo"
                    hitSlop={14}
                    onPress={() => void removeSaved(dial.id, dial.imageUri)}
                  >
                    <Trash2 size={iconSize.md} color={colors.textMuted} strokeWidth={ICON_STROKE} />
                  </Pressable>
                </View>
              ))}
            </View>
          </ScrollView>
        </View>
      )}
    </Screen>
  );
}
