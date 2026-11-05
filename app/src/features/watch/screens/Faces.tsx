import { File } from "expo-file-system";
import { Image, type ImageProps } from "expo-image";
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
import { checkFaceFile } from "../faceFile";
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
function useThumbSource(id: string, card?: DialCard) {
  const local = useSavedFaces((s) => s.faces.find((f) => f.id === id)?.previewUri);
  return card ? deviceImage(card.preview) : local ? { uri: local } : null;
}

function FaceThumb({ id, card, size = 56 }: { id: string; card?: DialCard; size?: number }) {
  const { colors } = useTheme();
  const source = useThumbSource(id, card);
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

/** Saved rows fly their own thumbnail, so the gallery tile of the same face stays put. */
const savedHero = (id: string) => `saved:${id}`;

function SavedRow({
  face,
  card,
  origin,
  onOpen,
}: {
  face: SavedFace;
  card?: DialCard;
  origin: SavedFaceOrigin;
  onOpen(face: SavedFace, card?: DialCard): void;
}) {
  const { colors } = useTheme();
  const onWatch = useFaceStore((s) => s.installed.find((f) => f.id === face.id));
  const name = `Face ${card?.name ?? face.id}`;
  const hero = useHeroSource(savedHero(face.id), "sheet");
  const source = useThumbSource(face.id, card);
  const open = () =>
    source
      ? hero.fly(
          <Image
            source={source}
            style={{ flex: 1, borderRadius: radius.pill }}
            contentFit="cover"
          />,
          () => onOpen(face, card),
        )
      : onOpen(face, card);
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
      <ScalePressable
        accessibilityRole="button"
        accessibilityLabel={`Open ${name}`}
        onPress={open}
        style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: space.md }}
      >
        <HeroAnchor source={hero}>
          <FaceThumb id={face.id} card={card} />
        </HeroAnchor>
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
      </ScalePressable>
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
 * Faces kept on this phone, from the gallery or a file. Tapping one opens its sheet to install it,
 * or install it again; switching to a face already on the watch is done from On your watch. The
 * gallery's answer tells which can be downloaded again.
 */
function Saved({ onOpen }: { onOpen(face: SavedFace, card?: DialCard): void }) {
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
            onOpen={onOpen}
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

/** What the face sheet shows and installs, wherever the face came from. */
interface SheetFace {
  /** The number the watch and the saved faces know it by. */
  id: string;
  /** Install job key: a running install of this face shows in its sheet. */
  job: string;
  title: string;
  preview?: ImageProps["source"];
  /** The flight the preview takes over: a gallery tile's or a saved row's. */
  hero: string;
  details: (string | false | null | undefined)[];
  /** Why this file cannot go on the watch, when it cannot. */
  problem?: string;
  /** The file to send, saved on the phone first. */
  prepare(): Promise<Uint8Array>;
  /** Checked again just before sending: the watch's size may not have been known before. */
  recheck?(): string | null;
}

/** A gallery face; installs from the saved copy when there is one, else downloads and saves it. */
function galleryFace(
  dial: DialCard,
  download: (dial: DialCard) => Promise<Uint8Array>,
  hero = `face:${dial.id}`,
): SheetFace {
  return {
    id: faceKey(dial),
    job: String(dial.id),
    title: `Face ${dial.name}`,
    preview: deviceImage(dial.preview),
    hero,
    details: [dial.styleName, dial.fileSize.trim()],
    prepare: async () => (await readSavedFace(faceKey(dial))) ?? saveFace(await download(dial)),
  };
}

/** A face file: picked from the phone's storage, or one already saved here. */
function fileFace(
  bytes: Uint8Array,
  options: { name?: string; preview?: string; saved?: boolean },
): SheetFace {
  const check = checkFaceFile(bytes, useFaceStore.getState().params);
  const header = check.ok ? check.header : null;
  const id = header ? String(header.id) : (options.name ?? "file");
  const recheck = () => {
    const again = checkFaceFile(bytes, useFaceStore.getState().params);
    return again.ok ? null : again.message;
  };
  return {
    id,
    job: `file:${id}`,
    title: header ? `Face ${header.id}` : "Face file",
    preview: options.preview ? { uri: options.preview } : undefined,
    hero: savedHero(id),
    details: [
      options.name,
      `${Math.round(bytes.length / 1024)} KB`,
      header && `${header.width} x ${header.height}`,
    ],
    problem: check.ok ? undefined : check.message,
    prepare: async () => (options.saved ? bytes : saveFace(bytes)),
    recheck,
  };
}

/** The preview inside a face file, as a data URI for the sheet. */
function previewSource(bytes: Uint8Array): string | undefined {
  const png = facePreviewPng(bytes);
  return png ? `data:image/png;base64,${bytesToBase64(png)}` : undefined;
}

/** A .bin from the phone's storage. Checked before it is shown, so a bad file never sends. */
async function pickFaceFile(): Promise<SheetFace | null> {
  const picked = await File.pickFileAsync({ mimeTypes: "*/*" });
  if (picked.canceled) return null;
  const bytes = await picked.result.bytes();
  return fileFace(bytes, { name: picked.result.name, preview: previewSource(bytes) });
}

/** One sheet for every face: from the gallery, saved on the phone or picked from a file. */
function FaceSheet({
  face,
  onClose,
  onPickAgain,
}: {
  face: SheetFace | null;
  onClose(): void;
  /** Offered when a picked file cannot be installed. */
  onPickAgain?(): void;
}) {
  const installed = useFaceStore((s) => s.installed);
  const job = useFaceStore((s) => s.job);
  const [replaceId, setReplaceId] = useState<string | undefined>();
  // Kept while the sheet closes, so it does not empty mid-animation.
  const [shown, setShown] = useState(face);
  const [problem, setProblem] = useState(face?.problem);
  useEffect(() => {
    if (face) {
      setShown(face);
      setProblem(face.problem);
    }
    setReplaceId(undefined);
  }, [face]);
  const full = needsReplacement(installed, USER_FACES);
  const busy = job?.phase === "downloading" || job?.phase === "sending";
  const saved = useSavedFaces((s) => s.faces.some((f) => shown && f.id === shown.id));
  const onWatch = installed.some((f) => shown && f.id === shown.id);
  const running = shown !== null && job?.key === shown.job;

  const install = async () => {
    if (!shown) return;
    const stop = shown.recheck?.();
    if (stop) {
      setProblem(stop);
      return;
    }
    const ok = await runFaceJob(
      shown.job,
      shown.title,
      shown.prepare,
      (client, file, onProgress) => client.installWatchFace(file, { replaceId, onProgress }),
      { replacing: full },
    );
    if (ok) haptic.success();
    else haptic.warning();
  };

  return (
    <Sheet hero visible={face !== null} onClose={onClose} title={shown?.title ?? ""}>
      {shown && (
        <View style={{ gap: space.md }}>
          {shown.preview && (
            <View style={{ alignItems: "center" }}>
              <HeroTarget id={shown.hero}>
                <Image
                  source={shown.preview}
                  accessibilityLabel={`Preview of ${shown.title}`}
                  style={{ width: 208, height: 208, borderRadius: radius.pill }}
                  contentFit="cover"
                />
              </HeroTarget>
            </View>
          )}
          <Text variant="label" tone="muted" style={{ textAlign: "center" }}>
            {[...shown.details, saved && "Saved on this phone"].filter(Boolean).join(" · ")}
          </Text>
          {onWatch && !running && (
            <Text variant="label" tone="muted">
              This face is on your watch. Installing again replaces it there.
            </Text>
          )}
          {running ? (
            <JobCard onFinish={onClose} />
          ) : problem ? (
            <Notice
              messages={[problem]}
              actionLabel={onPickAgain && "Choose another file"}
              onAction={onPickAgain}
            />
          ) : (
            <>
              {full && !onWatch && <ReplacePicker replaceId={replaceId} onPick={setReplaceId} />}
              <DeviceGate kind="watch" icon={LayoutGrid} note="Installing needs the watch." compact>
                <Button
                  label={onWatch ? "Install again" : "Install on watch"}
                  disabled={busy}
                  onPress={() => void install()}
                />
              </DeviceGate>
            </>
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
  const download = useDialDownload();
  const [styleType, setStyleType] = useState<number>(ALL_STYLES);
  const [sheet, setSheet] = useState<{ face: SheetFace; picked?: boolean } | null>(null);
  const chooseFile = () =>
    toastOnFailure(
      pickFaceFile().then((face) => face && setSheet({ face, picked: true })),
      "Could not read that file",
    );
  useEffect(() => {
    if (online) void refreshFaces();
  }, [online, seq]);
  useEffect(loadSavedFaces, []);
  const openGallery = (dial: DialCard, hero?: string) =>
    setSheet({ face: galleryFace(dial, (d) => download.mutateAsync(d), hero) });
  const openSaved = (face: SavedFace, card?: DialCard) =>
    card
      ? openGallery(card, savedHero(face.id))
      : toastOnFailure(
          readSavedFace(face.id).then((bytes) => {
            if (!bytes) {
              toast("That face file is gone. Download it again.");
              return;
            }
            setSheet({ face: fileFace(bytes, { preview: face.previewUri, saved: true }) });
          }),
          "Could not read that face",
        );
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ListHeaderBar title="Faces" />
      <Gallery
        styleType={styleType}
        onStyle={setStyleType}
        onOpen={(dial) => openGallery(dial)}
        header={
          <View style={{ gap: space.md }}>
            <ConnectionBanner offlineNote="You can still browse the gallery. Installing needs the watch." />
            <JobCard />
            <Saved onOpen={openSaved} />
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
      <FaceSheet
        face={sheet?.face ?? null}
        onClose={() => setSheet(null)}
        onPickAgain={
          sheet?.picked
            ? () => {
                setSheet(null);
                chooseFile();
              }
            : undefined
        }
      />
    </View>
  );
}
