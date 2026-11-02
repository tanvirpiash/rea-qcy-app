import { useRouter } from "expo-router";
import { CircleHelp, Contact, Pencil, Plus, Siren, Trash2 } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Linking, Pressable, View } from "react-native";

import { requestPermissions } from "../../../../modules/qcy-native";
import { useCallGuide } from "../../../cloud";
import {
  Button,
  confirm,
  ListRow,
  ScalePressable,
  Screen,
  SegmentedControl,
  Sheet,
  Skeleton,
  Slider,
  SwitchRow,
  Text,
  toast,
  toastOnFailure,
  Section,
  Labeled,
  TextField,
  useOpenCount,
} from "../../../components";
import { getRepos } from "../../../db";
import { useContacts, useQuickReplies } from "../../../db/hooks";
import { getDeviceManager } from "../../../devices";
import { haptic } from "../../../lib/haptics";
import { S7_CAPABILITIES } from "../../../protocols/watch";
import { type AppSettings, useSettingsStore, useWatchStore } from "../../../store";
import { ICON_STROKE, iconSize, MIN_TAP, space, useTheme } from "../../../theme";
import { type CallMode, lockedCallModes } from "../format";
import { createListQueue } from "../listQueue";
import { useWatchOnline, withWatch } from "../session";
import { ConnectionBanner } from "../ui";

const MODES = [
  { value: "off", label: "Off" },
  { value: "reminder", label: "Reminder" },
  { value: "bluetooth", label: "Bluetooth" },
] as const;

const MODE_TEXT: Record<CallMode, string> = {
  off: "Calls do not appear on the watch.",
  reminder: "The watch shows who is calling. You can reject from the watch.",
  bluetooth: "Answer and talk on the watch, through its own speaker and microphone.",
};

const MAX_REPLIES = S7_CAPABILITIES.limits.smsReplies;
const REPLY_LENGTH = 122;
/** The icon is 20: this makes the 48 tap target. */
const ICON_HIT_SLOP = 14;

/** Runs in turn, so a change never builds on a list from before the last one. */
const replyQueue = createListQueue<string>({
  load: async () => (await (await getRepos()).quickReplies.list()).map((r) => r.text),
  save: async (texts) => (await getRepos()).quickReplies.replaceAll(texts),
});

function ReplyForm({
  initial,
  onSave,
  onClose,
}: {
  initial: string;
  onSave(text: string): void;
  onClose(): void;
}) {
  const online = useWatchOnline();
  const [draft, setDraft] = useState(initial);
  return (
    <View style={{ gap: space.md }}>
      <TextField
        accessibilityLabel="Reply text"
        autoFocus
        multiline
        maxLength={REPLY_LENGTH}
        value={draft}
        onChangeText={setDraft}
      />
      <Button
        label={online ? "Save" : "Connect your watch to save"}
        disabled={draft.trim() === "" || !online}
        onPress={() => {
          onSave(draft.trim());
          onClose();
        }}
      />
    </View>
  );
}

function ReplySheet({
  visible,
  initial,
  onSave,
  onClose,
}: {
  visible: boolean;
  initial: string;
  onSave(text: string): void;
  onClose(): void;
}) {
  const opened = useOpenCount(visible);
  return (
    <Sheet visible={visible} onClose={onClose} title="Quick reply">
      <ReplyForm key={opened} initial={initial} onSave={onSave} onClose={onClose} />
    </Sheet>
  );
}

function QuickReplies() {
  const { colors } = useTheme();
  const replies = useQuickReplies();
  const online = useWatchOnline();
  const enabled = useSettingsStore((s) => s.quickReplyEnabled);
  const update = useSettingsStore((s) => s.update);
  const [editing, setEditing] = useState<number | "new" | null>(null);

  const save = async (change: (texts: string[]) => string[]) => {
    try {
      const sent = await replyQueue.commit(
        change,
        // The list stays on the phone with the switch on, or the watch would show stale replies.
        async (texts) =>
          (await withWatch("Could not update the watch", async (c) => {
            await c.syncSmsReplies(texts.slice(0, MAX_REPLIES));
            return true;
          })) === true,
      );
      if (sent) haptic.success();
    } catch {
      toast("Could not save that reply");
    }
  };

  const remove = async (index: number, text: string) => {
    const yes = await confirm({
      title: "Delete this reply?",
      message: text,
      confirmLabel: "Delete",
      destructive: true,
    });
    if (yes) await save((texts) => texts.filter((_, n) => n !== index));
  };

  const toggle = async (on: boolean) => {
    if (on && !(await requestPermissions("sms"))) {
      toast("SMS permission is needed to reply");
      return;
    }
    update({ quickReplyEnabled: on });
    if (on && replies?.length) await save((texts) => [...texts]);
  };

  return (
    <Section title="Reject with a message">
      <SwitchRow
        title="SMS quick reply"
        subtitle={
          online
            ? "Reject a call from the watch with one of these"
            : "Needs the watch: the replies are stored on it"
        }
        value={enabled}
        disabled={!online}
        onChange={(on) => {
          toastOnFailure(toggle(on), "Could not change quick reply");
        }}
      />
      {enabled && replies === undefined && <Skeleton height={48} />}
      {enabled &&
        replies?.map((reply, index) => (
          <ListRow
            key={reply.id}
            title={reply.text}
            onPress={online ? () => setEditing(index) : undefined}
            right={
              online ? (
                <View style={{ flexDirection: "row", gap: space.lg, alignItems: "center" }}>
                  <Pencil size={iconSize.md} color={colors.textMuted} strokeWidth={ICON_STROKE} />
                  {replies.length > 1 && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Delete ${reply.text}`}
                      hitSlop={ICON_HIT_SLOP}
                      onPress={() => void remove(index, reply.text)}
                    >
                      <Trash2 size={iconSize.md} color={colors.danger} strokeWidth={ICON_STROKE} />
                    </Pressable>
                  )}
                </View>
              ) : undefined
            }
          />
        ))}
      {enabled && online && (replies?.length ?? 0) < MAX_REPLIES && (
        <ListRow icon={Plus} title="Add a reply" onPress={() => setEditing("new")} />
      )}
      <ReplySheet
        visible={editing !== null}
        initial={typeof editing === "number" ? (replies?.[editing]?.text ?? "") : ""}
        onClose={() => setEditing(null)}
        onSave={(text) => {
          const index = editing;
          void save((texts) =>
            typeof index === "number"
              ? texts.map((old, n) => (n === index ? text : old))
              : [...texts, text],
          );
        }}
      />
    </Section>
  );
}

/** False when the mode did not change, for a reason already told to the user. */
async function switchCallMode(next: CallMode, bluetoothOn: boolean): Promise<boolean> {
  if (next !== "off" && !(await requestPermissions("calls"))) {
    toast("Phone and contacts permissions are needed for calls");
    return false;
  }
  const wantBluetooth = next === "bluetooth";
  if (wantBluetooth === bluetoothOn) return true;
  const done = await withWatch("Could not change Bluetooth calls", async (c) => {
    await c.setBluetoothCall(wantBluetooth);
    await (await getDeviceManager()).refreshBluetoothCall();
    return true;
  });
  return done === true;
}

async function applyCallMode(
  next: CallMode,
  bluetoothOn: boolean,
  update: (changes: Partial<AppSettings>) => void,
) {
  try {
    if (!(await switchCallMode(next, bluetoothOn))) return;
    update({
      callRemind: next !== "off",
      ...(next === "off" ? { quickReplyEnabled: false } : {}),
    });
    haptic.success();
  } catch {
    toast("Could not change call mode");
  }
}

export function Calls() {
  const router = useRouter();
  const { colors } = useTheme();
  const callRemind = useSettingsStore((state) => state.callRemind);
  const callDelayEnabled = useSettingsStore((state) => state.callDelayEnabled);
  const callDelaySeconds = useSettingsStore((state) => state.callDelaySeconds);
  const update = useSettingsStore((state) => state.update);
  const bt3 = useWatchStore((s) => s.bt3);
  const online = useWatchOnline();
  const favorites = useContacts("favorite");
  const emergency = useContacts("emergency");
  const { data: guide } = useCallGuide();
  const reported: CallMode = !callRemind ? "off" : bt3?.switchOn ? "bluetooth" : "reminder";
  const [pending, setPending] = useState<CallMode | null>(null);
  const [delay, setDelay] = useState<number | null>(null);
  const mode = pending ?? reported;

  useEffect(() => {
    if (online) {
      getDeviceManager()
        .then((m) => m.refreshBluetoothCall())
        .catch(() => undefined);
    }
  }, [online]);

  const choose = async (next: CallMode) => {
    if (pending !== null) return;
    setPending(next);
    await applyCallMode(next, bt3?.switchOn ?? false, update).finally(() => setPending(null));
  };

  return (
    <Screen title="Calls" back>
      <ConnectionBanner offlineNote="Call reminders work on this phone, so changes apply now. Bluetooth calls and quick replies need the watch." />
      <SegmentedControl
        options={MODES}
        value={mode}
        disabled={lockedCallModes(mode, online)}
        onChange={(value) => void choose(value)}
      />
      <Text variant="label" tone="muted">
        {MODE_TEXT[mode]}
      </Text>
      {mode === "bluetooth" && bt3 && (
        <Text variant="label" tone="muted">
          {!online
            ? "Bluetooth audio needs the watch to be connected."
            : bt3.connected
              ? "Bluetooth audio is connected."
              : bt3.paired
                ? "Paired. Waiting for the audio connection."
                : "Accept the pairing request when your phone shows it."}
        </Text>
      )}
      {mode === "reminder" && (
        <Section title="Timing">
          <SwitchRow
            title="Delay the reminder"
            subtitle="Wait before the watch rings"
            value={callDelayEnabled}
            onChange={(callDelayEnabled) => update({ callDelayEnabled })}
          />
          {callDelayEnabled && (
            <Labeled label="Delay" value={`${delay ?? callDelaySeconds} seconds`}>
              <Slider
                label="Delay in seconds"
                min={3}
                max={30}
                value={callDelaySeconds}
                onChange={setDelay}
                onCancel={() => setDelay(null)}
                onCommit={(callDelaySeconds) => {
                  setDelay(null);
                  update({ callDelaySeconds });
                }}
              />
            </Labeled>
          )}
        </Section>
      )}
      {mode !== "off" && <QuickReplies />}
      <Section title="On the watch">
        <ListRow
          icon={Contact}
          title="Frequent contacts"
          value={favorites ? String(favorites.length) : undefined}
          subtitle={`Up to ${S7_CAPABILITIES.limits.contacts}`}
          onPress={() => router.push("/watch/contacts/favorite")}
        />
        <ListRow
          icon={Siren}
          title="Emergency contact"
          subtitle={emergency?.[0]?.name ?? "Not set"}
          onPress={() => router.push("/watch/contacts/emergency")}
        />
      </Section>
      {!!guide && (
        <ScalePressable
          accessibilityRole="link"
          onPress={() => toastOnFailure(Linking.openURL(guide), "Could not open that page")}
          style={{ flexDirection: "row", gap: space.sm, minHeight: MIN_TAP, alignItems: "center" }}
        >
          <CircleHelp size={iconSize.md} strokeWidth={ICON_STROKE} color={colors.textMuted} />
          <Text tone="muted">Having trouble with call reminders?</Text>
        </ScalePressable>
      )}
    </Screen>
  );
}
