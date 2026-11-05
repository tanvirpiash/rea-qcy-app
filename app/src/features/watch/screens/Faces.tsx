import { File } from "expo-file-system";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { CloudOff, FileUp, ImagePlus, LayoutGrid, Trash2 } from "lucide-react-native";
import { useEffect, useState } from "react";
import { FlatList, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  deviceImage,
  type DialCard,
  useDialDownload,
  useDialList,
  useDialsByIds,
  useDialStyles,
} from "../../../cloud";
import {
  Button,
  Card,
  Chip,
  confirm,
  EmptyState,
  HeroAnchor,
  HeroTarget,
  ScalePressable,
  Sheet,
  Skeleton,
  Text,
  useHeroSource,
  Section,
  ListHeaderBar,
  Notice,
  SectionTitle,
  toast,
  toastOnFailure,
} from "../../../components";
import { DeviceGate } from "../../devices/DeviceLink";
import { haptic } from "../../../lib/haptics";
import { S7_CAPABILITIES, type WatchFaceInfo } from "../../../protocols/watch";
import { useWatchStore } from "../../../store";
import { GUTTER, ICON_STROKE, iconSize, radius, space, useTheme } from "../../../theme";
import {
  clearFaceJob,
  isCurrentFace,
  isAddedFace,
  isDeletableFace,
  needsReplacement,
  refreshFaces,
  retryFaceJob,
  runFaceJob,
  useFaceStore,
} from "../faces";
import { bytesToBase64 } from "../../../ble/base64";
import { checkFaceFile, type FaceFileResult } from "../faceFile";
import { facePreviewPng } from "../facePreview";
import { deleteSavedFaceText, type SavedFaceOrigin } from "../faceJob";
import {
  deleteSavedFace,
  loadSavedFaces,
  readSavedFace,
  saveFace,
  type SavedFace,
  useSavedFaces,
} from "../faceLibrary";
import { useWatchOnline, withWatch } from "../session";
import { ConnectionBanner } from "../ui";

const ALL_STYLES = 0;
/** The server's own "latest" entry repeats All. */
const HIDDEN_STYLE = -999;
const COLUMNS = 2;

const USER_FACES = S7_CAPABILITIES.limits.userFaces;

const faceCard = (cards: readonly DialCard[] | undefined, face: WatchFaceInfo) =>
  cards?.find((c) => String(c.id) === face.id || String(c.sortPage) === face.id);

const finish = (onFinish?: () => void) => {
  clearFaceJob();
  onFinish?.();
};

/**
 * The running install. Shown at the top of the screen and inside the sheet it was started from;
 * `onFinish` lets the sheet close itself with Done or Dismiss.
 */
function JobCard({ onFinish }: { onFinish?(): void } = {}) {
  const { colors } = useTheme();
  const job = useFaceStore((s) => s.job);
  const online = useWatchOnline();
  if (!job) return null;
  const { phase, title, progress, failure } = job;
  const text =
    phase === "downloading"
      ? `Preparing ${title}`
      : phase === "sending"
        ? `Sending ${title} ${Math.round(progress * 100)}%`
        : phase === "done"
          ? `${title} is on your watch`
          : `${title} was not installed`;
  return (
    <Card raised style={{ gap: space.sm }}>
      <Text accessibilityLiveRegion="polite">{text}</Text>
      {phase === "sending" && (
        <>
          <View style={{ height: 6, borderRadius: radius.pill, backgroundColor: colors.surface }}>
            <View
              style={{
                height: 6,
                width: `${progress * 100}%`,
                borderRadius: radius.pill,
                backgroundColor: colors.accent,
              }}
            />
          </View>
          <Text variant="label" tone="muted">
            Keep the watch near the phone. You can leave this screen.
          </Text>
        </>
      )}
      {phase === "failed" && (
        <>
          <Text variant="label" tone="muted">
            {failure}
          </Text>
          {job.retryable && (
            <Button
              label={online ? "Try again" : "Try again once connected"}
              disabled={!online}
              onPress={() => void retryFaceJob()}
            />
          )}
          <Button label="Dismiss" variant="secondary" onPress={() => finish(onFinish)} />
        </>
      )}
      {phase === "done" && (
        <Button label="Done" variant="secondary" onPress={() => finish(onFinish)} />
      )}
    </Card>
  );
}

/**
 * The gallery's picture when the gallery knows the face, else the preview saved from the face's own
 * file, so a face from a file shows itself too.
 */
function FaceThumb({ id, card, size = 56 }: { id: string; card?: DialCard; size?: number }) {
  const { colors } = useTheme();
  const local = useSavedFaces((s) => s.faces.find((f) => f.id === id)?.previewUri);
  const source = card ? deviceImage(card.preview) : local ? { uri: local } : null;
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: radius.pill,
        overflow: "hidden",
        backgroundColor: colors.surfaceRaised,
      }}
    >
      {source && <Image source={source} style={{ width: size, height: size }} contentFit="cover" />}
    </View>
  );
}

function FaceRow({ face, card }: { face: WatchFaceInfo; card?: DialCard }) {
  const { colors } = useTheme();
  const online = useWatchOnline();
  const current = isCurrentFace(face);
  const apply = async () => {
    const done = await withWatch("Could not change the face", async (c) => {
      await c.applyWatchFace(face.id, face.version);
      return true;
    });
    if (done) {
      haptic.success();
      await refreshFaces();
    }
  };
  const remove = async () => {
    const yes = await confirm({
      title: "Delete this face?",
      message: "It is removed from the watch.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!yes) return;
    const done = await withWatch("Could not delete the face", async (c) => {
      await c.deleteWatchFace(face.id, face.version);
      return true;
    });
    if (done) await refreshFaces();
  };
  const name = `Face ${card?.name ?? face.id}`;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: space.md,
        paddingVertical: space.sm,
      }}
    >
      <FaceThumb id={face.id} card={card} />
      <View style={{ flex: 1 }}>
        <Text>{name}</Text>
        <Text variant="label" tone={current ? "accent" : "muted"}>
          {current ? "On your watch now" : `Version ${face.version || "--"}`}
        </Text>
      </View>
      {!current && online && <Chip label="Apply" onPress={() => void apply()} />}
      {!current && online && isDeletableFace(face) && (
        <ScalePressable
          accessibilityLabel={`Delete ${name}`}
          hitSlop={14}
          onPress={() => void remove()}
        >
          <Trash2 size={iconSize.md} color={colors.danger} strokeWidth={ICON_STROKE} />
        </ScalePressable>
      )}
    </View>
  );
}

function SavedRow({
  face,
  card,
  origin,
  onInstall,
}: {
  face: SavedFace;
  card?: DialCard;
  origin: SavedFaceOrigin;
  onInstall(face: SavedFace): void;
}) {
  const { colors } = useTheme();
  const online = useWatchOnline();
  const onWatch = useFaceStore((s) => s.installed.find((f) => f.id === face.id));
  const name = `Face ${card?.name ?? face.id}`;
  const remove = async () => {
    const yes = await confirm({
      title: "Delete from this phone?",
      message: deleteSavedFaceText(origin, onWatch !== undefined),
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!yes) return;
    try {
      deleteSavedFace(face.id);
    } catch {
      toast("Could not delete that face");
    }
  };
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: space.md,
        paddingVertical: space.sm,
      }}
    >
      <FaceThumb id={face.id} card={card} />
      <View style={{ flex: 1 }}>
        <Text>{name}</Text>
        <Text variant="label" tone={onWatch && isCurrentFace(onWatch) ? "accent" : "muted"}>
          {[
            onWatch
              ? isCurrentFace(onWatch)
                ? "On your watch now"
                : "On your watch"
              : `${Math.round(face.size / 1024)} KB`,
            origin === "file" && "From a file",
          ]
            .filter(Boolean)
            .join(" · ")}
        </Text>
      </View>
      {!onWatch && online && <Chip label="Install" onPress={() => onInstall(face)} />}
      <ScalePressable
        accessibilityLabel={`Delete ${name} from this phone`}
        hitSlop={14}
        onPress={() => void remove()}
      >
        <Trash2 size={iconSize.md} color={colors.danger} strokeWidth={ICON_STROKE} />
      </ScalePressable>
    </View>
  );
}

/**
 * Faces kept on this phone, from the gallery or a file. Ones already on the watch are applied from
 * On your watch. The gallery's answer tells which can be downloaded again.
 */
function Saved({ onInstall }: { onInstall(face: SavedFace): void }) {
  const faces = useSavedFaces((s) => s.faces);
  const { data: cards } = useDialsByIds(faces.map((f) => f.id));
  if (faces.length === 0) return null;
  return (
    <Section title="Saved faces">
      {faces.map((face) => {
        const card = cards?.find((c) => String(c.sortPage ?? c.name) === face.id);
        return (
          <SavedRow
            key={face.id}
            face={face}
            card={card}
            origin={card ? "gallery" : cards ? "file" : "unknown"}
            onInstall={onInstall}
          />
        );
      })}
    </Section>
  );
}

function Installed() {
  const installed = useFaceStore((s) => s.installed).filter(isAddedFace);
  const loading = useFaceStore((s) => s.loading);
  const loadFailed = useFaceStore((s) => s.loadFailed);
  const online = useWatchOnline();
  const ids = installed.map((f) => f.id);
  const { data: cards } = useDialsByIds(ids);
  if (!online && installed.length === 0) return null;
  if (loading && installed.length === 0) return <Skeleton height={96} rounded={radius.card} />;
  if (loadFailed && online) {
    return (
      <Notice
        messages={["The watch did not list its faces."]}
        actionLabel="Try again"
        onAction={() => void refreshFaces()}
      />
    );
  }
  // Built-in faces only: nothing added from the phone to list.
  if (installed.length === 0) return null;
  return (
    <Section title={online ? "On your watch" : "On your watch, last known"}>
      {installed.map((face) => (
        <FaceRow key={face.id} face={face} card={faceCard(cards, face)} />
      ))}
    </Section>
  );
}

/** A third downloaded face replaces one; the watch's first deletable face unless one is picked. */
function ReplacePicker({
  replaceId,
  onPick,
}: {
  replaceId: string | undefined;
  onPick(id: string): void;
}) {
  const deletable = useFaceStore((s) => s.installed).filter(isDeletableFace);
  const { data: cards } = useDialsByIds(deletable.map((f) => f.id));
  return (
    <View style={{ gap: space.sm }}>
      <Text variant="label" tone="muted">
        The watch has room for {USER_FACES} added faces. Choose one to replace.
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
        {deletable.map((face, n) => {
          const card = faceCard(cards, face);
          return (
            <Chip
              key={face.id}
              label={`Face ${card?.name ?? n + 1}`}
              leading={
                card && (
                  <Image
                    source={deviceImage(card.preview)}
                    style={{ width: 24, height: 24, borderRadius: radius.pill }}
                    contentFit="cover"
                  />
                )
              }
              selected={(replaceId ?? deletable[0]?.id) === face.id}
              onPress={() => onPick(face.id)}
            />
          );
        })}
      </View>
    </View>
  );
}

/** The number in the face file's header, which the cloud also lists as `sortPage` and `name`. */
const faceKey = (dial: DialCard) => String(dial.sortPage ?? dial.name);

function Detail({ dial, onClose }: { dial: DialCard | null; onClose(): void }) {
  const download = useDialDownload();
  const installed = useFaceStore((s) => s.installed);
  const job = useFaceStore((s) => s.job);
  const [replaceId, setReplaceId] = useState<string | undefined>();
  const [shown, setShown] = useState(dial);
  useEffect(() => {
    if (dial) setShown(dial);
    setReplaceId(undefined);
  }, [dial]);
  const full = needsReplacement(installed, USER_FACES);
  const busy = job?.phase === "downloading" || job?.phase === "sending";
  const saved = useSavedFaces((s) => s.faces.some((f) => shown && f.id === faceKey(shown)));

  const install = async () => {
    if (!shown) return;
    const target = shown;
    const ok = await runFaceJob(
      String(target.id),
      `Face ${target.name}`,
      async () =>
        (await readSavedFace(faceKey(target))) ?? saveFace(await download.mutateAsync(target)),
      (client, file, onProgress) => client.installWatchFace(file, { replaceId, onProgress }),
      { replacing: full },
    );
    if (ok) haptic.success();
    else haptic.warning();
  };

  return (
    <Sheet hero visible={dial !== null} onClose={onClose} title={shown ? `Face ${shown.name}` : ""}>
      {shown && (
        <View style={{ gap: space.md }}>
          <View style={{ alignItems: "center" }}>
            <HeroTarget id={`face:${shown.id}`}>
              <Image
                source={deviceImage(shown.preview)}
                accessibilityLabel={`Preview of face ${shown.name}`}
                style={{ width: 208, height: 208, borderRadius: radius.pill }}
                contentFit="cover"
              />
            </HeroTarget>
          </View>
          <Text variant="label" tone="muted" style={{ textAlign: "center" }}>
            {[shown.styleName, shown.fileSize.trim(), saved && "Saved on this phone"]
              .filter(Boolean)
              .join(" · ")}
          </Text>
          {job?.key === String(shown.id) ? (
            <JobCard onFinish={onClose} />
          ) : (
            <>
              {full && <ReplacePicker replaceId={replaceId} onPick={setReplaceId} />}
              <DeviceGate kind="watch" icon={LayoutGrid} note="Installing needs the watch." compact>
                <Button label="Install on watch" disabled={busy} onPress={() => void install()} />
              </DeviceGate>
            </>
          )}
        </View>
      )}
    </Sheet>
  );
}

interface PickedFace {
  name: string;
  bytes: Uint8Array;
  check: FaceFileResult;
  /** Already in the faces folder. */
  saved?: boolean;
  /** The file's own preview, as an image source; absent when the file carries none. */
  preview?: string;
}

/** The preview inside a face file, as a data URI for the sheet. */
function previewSource(bytes: Uint8Array): string | undefined {
  const png = facePreviewPng(bytes);
  return png ? `data:image/png;base64,${bytesToBase64(png)}` : undefined;
}

/** A .bin from the phone's storage. Checked before it is shown, so a bad file never sends. */
async function pickFaceFile(): Promise<PickedFace | null> {
  const picked = await File.pickFileAsync({ mimeTypes: "*/*" });
  if (picked.canceled) return null;
  const bytes = await picked.result.bytes();
  return {
    name: picked.result.name,
    bytes,
    check: checkFaceFile(bytes, useFaceStore.getState().params),
    preview: previewSource(bytes),
  };
}

function FileSheet({
  picked,
  onClose,
  onPickAgain,
}: {
  picked: PickedFace | null;
  onClose(): void;
  onPickAgain(): void;
}) {
  const installed = useFaceStore((s) => s.installed);
  const job = useFaceStore((s) => s.job);
  const [replaceId, setReplaceId] = useState<string | undefined>();
  const [shown, setShown] = useState(picked);
  useEffect(() => {
    if (picked) setShown(picked);
    setReplaceId(undefined);
  }, [picked]);
  const full = needsReplacement(installed, USER_FACES);
  const busy = job?.phase === "downloading" || job?.phase === "sending";
  const header = shown?.check.ok ? shown.check.header : null;

  const install = async () => {
    if (!shown || !header) return;
    const { bytes, saved } = shown;
    // The watch's size may have been unknown at pick time.
    const check = checkFaceFile(bytes, useFaceStore.getState().params);
    if (!check.ok) {
      setShown({ ...shown, check });
      return;
    }
    const ok = await runFaceJob(
      `file:${header.id}`,
      `Face ${header.id}`,
      async () => (saved ? bytes : saveFace(bytes)),
      (client, file, onProgress) => client.installWatchFace(file, { replaceId, onProgress }),
      { replacing: full },
    );
    if (ok) haptic.success();
    else haptic.warning();
  };

  return (
    <Sheet
      visible={picked !== null}
      onClose={onClose}
      title={header ? `Face ${header.id}` : "Face file"}
    >
      {shown && (
        <View style={{ gap: space.md }}>
          {shown.preview && (
            <Image
              source={{ uri: shown.preview }}
              accessibilityLabel="Preview of this face"
              style={{
                width: 208,
                height: 208,
                borderRadius: radius.pill,
                alignSelf: "center",
              }}
              contentFit="cover"
            />
          )}
          <Text variant="label" tone="muted">
            {[
              shown.name,
              `${Math.round(shown.bytes.length / 1024)} KB`,
              header && `${header.width} x ${header.height}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
          {header && job?.key === `file:${header.id}` ? (
            <JobCard onFinish={onClose} />
          ) : shown.check.ok ? (
            <>
              {full && <ReplacePicker replaceId={replaceId} onPick={setReplaceId} />}
              <DeviceGate kind="watch" icon={LayoutGrid} note="Installing needs the watch." compact>
                <Button label="Install on watch" disabled={busy} onPress={() => void install()} />
              </DeviceGate>
            </>
          ) : (
            <Notice
              messages={[shown.check.message]}
              actionLabel="Choose another file"
              onAction={onPickAgain}
            />
          )}
        </View>
      )}
    </Sheet>
  );
}

function FaceTile({ dial, onOpen }: { dial: DialCard; onOpen(dial: DialCard): void }) {
  const { colors } = useTheme();
  const hero = useHeroSource(`face:${dial.id}`, "sheet");
  const round = { flex: 1, borderRadius: radius.pill };
  return (
    <ScalePressable
      accessibilityLabel={`Face ${dial.name}`}
      onPress={() =>
        hero.fly(
          <Image source={deviceImage(dial.preview)} style={round} contentFit="cover" />,
          () => onOpen(dial),
        )
      }
      style={{
        flex: 1 / COLUMNS,
        aspectRatio: 1,
        padding: space.md,
        borderRadius: radius.card,
        backgroundColor: colors.surface,
      }}
    >
      <HeroAnchor source={hero} style={{ flex: 1 }}>
        <Image
          source={deviceImage(dial.preview)}
          transition={180}
          style={round}
          contentFit="cover"
        />
      </HeroAnchor>
    </ScalePressable>
  );
}

function Gallery({
  styleType,
  onStyle,
  header,
  onOpen,
}: {
  styleType: number;
  onStyle(style: number): void;
  header: React.ReactElement;
  onOpen(dial: DialCard): void;
}) {
  const insets = useSafeAreaInsets();
  const { data: styles } = useDialStyles();
  const list = useDialList(styleType);
  const dials = list.data?.pages.flatMap((p) => p.rows) ?? [];
  const chips = (styles ?? [{ styleType: ALL_STYLES, styleName: "All" }]).filter(
    (s) => s.styleType !== HIDDEN_STYLE,
  );
  return (
    <FlatList
      data={dials}
      numColumns={COLUMNS}
      keyExtractor={(dial) => String(dial.id)}
      columnWrapperStyle={{ gap: space.md }}
      contentContainerStyle={{
        paddingHorizontal: GUTTER,
        paddingBottom: insets.bottom + space.xxl,
        gap: space.md,
      }}
      onEndReachedThreshold={0.5}
      onEndReached={() => {
        if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
      }}
      ListFooterComponent={
        list.isFetchingNextPage ? (
          <Skeleton height={96} rounded={radius.card} />
        ) : list.isFetchNextPageError ? (
          <Notice
            messages={["More faces could not be loaded."]}
            actionLabel="Try again"
            onAction={() => void list.fetchNextPage()}
          />
        ) : undefined
      }
      ListHeaderComponent={
        <View style={{ gap: space.md }}>
          {header}
          <SectionTitle>Gallery</SectionTitle>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={{ flexDirection: "row", gap: space.sm }}>
              {chips.map((s) => (
                <Chip
                  key={s.styleType}
                  label={s.styleName}
                  selected={s.styleType === styleType}
                  onPress={() => onStyle(s.styleType)}
                />
              ))}
            </View>
          </ScrollView>
        </View>
      }
      ListEmptyComponent={
        list.isPending ? (
          <View style={{ flexDirection: "row", gap: space.md }}>
            <View style={{ flex: 1 }}>
              <Skeleton height={160} rounded={radius.card} />
            </View>
            <View style={{ flex: 1 }}>
              <Skeleton height={160} rounded={radius.card} />
            </View>
          </View>
        ) : (
          <EmptyState
            icon={list.isError ? CloudOff : LayoutGrid}
            title={list.isError ? "Gallery unavailable" : "No faces here"}
            message={list.isError ? "Check your internet connection." : undefined}
            actionLabel={list.isError ? "Try again" : undefined}
            onAction={() => void list.refetch()}
          />
        )
      }
      renderItem={({ item }) => <FaceTile dial={item} onOpen={onOpen} />}
    />
  );
}

export function Faces() {
  const router = useRouter();
  const { colors } = useTheme();
  const online = useWatchOnline();
  const seq = useWatchStore((s) => s.faceReportSeq);
  const [styleType, setStyleType] = useState<number>(ALL_STYLES);
  const [open, setOpen] = useState<DialCard | null>(null);
  const [picked, setPicked] = useState<PickedFace | null>(null);
  const chooseFile = () =>
    toastOnFailure(
      pickFaceFile().then((face) => face && setPicked(face)),
      "Could not read that file",
    );
  useEffect(() => {
    if (online) void refreshFaces();
  }, [online, seq]);
  useEffect(loadSavedFaces, []);
  const installSaved = (face: SavedFace) =>
    toastOnFailure(
      readSavedFace(face.id).then((bytes) => {
        if (!bytes) {
          toast("That face file is gone. Download it again.");
          return;
        }
        setPicked({
          name: "Saved on this phone",
          bytes,
          check: checkFaceFile(bytes, useFaceStore.getState().params),
          saved: true,
          preview: face.previewUri,
        });
      }),
      "Could not read that face",
    );
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ListHeaderBar title="Faces" />
      <Gallery
        styleType={styleType}
        onStyle={setStyleType}
        onOpen={setOpen}
        header={
          <View style={{ gap: space.md }}>
            <ConnectionBanner offlineNote="You can still browse the gallery. Installing needs the watch." />
            <JobCard />
            <Saved onInstall={installSaved} />
            <Installed />
            <Card
              onPress={() => router.push("/watch/photo-face")}
              style={{ flexDirection: "row", alignItems: "center", gap: space.md }}
            >
              <ImagePlus size={iconSize.lg} color={colors.accent} strokeWidth={ICON_STROKE} />
              <View style={{ flex: 1 }}>
                <Text>Use your photo</Text>
                <Text variant="label" tone="muted">
                  Make a face from a picture
                </Text>
              </View>
            </Card>
            <Card
              onPress={chooseFile}
              style={{ flexDirection: "row", alignItems: "center", gap: space.md }}
            >
              <FileUp size={iconSize.lg} color={colors.accent} strokeWidth={ICON_STROKE} />
              <View style={{ flex: 1 }}>
                <Text>Upload a face file</Text>
                <Text variant="label" tone="muted">
                  Install a .bin face saved on this phone
                </Text>
              </View>
            </Card>
          </View>
        }
      />
      <Detail dial={open} onClose={() => setOpen(null)} />
      <FileSheet
        picked={picked}
        onClose={() => setPicked(null)}
        onPickAgain={() => {
          setPicked(null);
          chooseFile();
        }}
      />
    </View>
  );
}
