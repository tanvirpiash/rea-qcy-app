import { useLocalSearchParams, useRouter } from "expo-router";
import { Contact as ContactIcon, Plus, Trash2 } from "lucide-react-native";
import { Contact, ContactField, requestPermissionsAsync } from "expo-contacts/next";
import { useState } from "react";
import { Pressable, View } from "react-native";

import {
  Button,
  confirm,
  EmptyState,
  ListRow,
  Screen,
  Skeleton,
  Text,
  toast,
  Section,
} from "../../../components";
import { type ContactList, getRepos } from "../../../db";
import { useContacts } from "../../../db/hooks";
import { openAppInfo } from "../../me/permissionActions";
import { haptic } from "../../../lib/haptics";
import { withBusy } from "../../../lib/withBusy";
import { S7_CAPABILITIES } from "../../../protocols/watch";
import { ICON_STROKE, iconSize, radius, space, useTheme } from "../../../theme";
import { cleanPhone } from "../format";
import { useWatchOnline, withWatch } from "../session";
import { ConnectionBanner } from "../ui";

/** The icon is 20: this makes the 48 tap target. */
const ICON_HIT_SLOP = 14;

/** Whole-list replace on the wire. Resolves false when the watch did not take it. */
export async function syncContactList(list: ContactList): Promise<boolean> {
  const rows = await (await getRepos()).contacts.list(list);
  // No wire form for an empty list: the vendor sends nothing either.
  if (rows.length === 0) return true;
  const contacts = rows.map(({ name, phone }) => ({ name, phone }));
  const done = await withWatch("Could not sync to the watch", async (c) => {
    if (list === "emergency") await c.syncSosContacts(contacts.slice(0, 1));
    else await c.syncContacts(contacts);
    return true;
  });
  if (done) haptic.success();
  return done === true;
}

export function Contacts() {
  const { list: param } = useLocalSearchParams<{ list: string }>();
  const list: ContactList = param === "emergency" ? "emergency" : "favorite";
  const emergency = list === "emergency";
  const router = useRouter();
  const { colors } = useTheme();
  const rows = useContacts(list);
  const online = useWatchOnline();
  const [syncing, setSyncing] = useState(false);
  const limit = emergency ? S7_CAPABILITIES.limits.sosContacts : S7_CAPABILITIES.limits.contacts;

  const sync = () =>
    withBusy(setSyncing, async () => {
      try {
        await syncContactList(list);
      } catch {
        toast("Could not sync to the watch");
      }
    });

  /** The device's own picker. The watch stores one emergency contact, so a new one replaces it. */
  const pickEmergency = async () => {
    const { granted, canAskAgain } = await requestPermissionsAsync();
    if (!granted) {
      // Android will not ask again, so a message alone would leave no way forward.
      if (canAskAgain) toast("Contacts permission is needed");
      else {
        toast("Turn on Contacts in app info");
        await openAppInfo();
      }
      return;
    }
    const picked = await Contact.presentPicker();
    if (!picked) return;
    const details = await picked.getDetails([ContactField.FULL_NAME, ContactField.PHONES]);
    const phone = cleanPhone(details.phones?.[0]?.number ?? "");
    if (!phone) {
      toast("That contact has no phone number");
      return;
    }
    const { contacts } = await getRepos();
    await contacts.replaceList("emergency", [{ name: details.fullName ?? phone, phone }]);
    await sync();
  };

  const add = () => {
    if (emergency) {
      pickEmergency().catch(() => toast("Could not open contacts"));
    } else {
      router.push("/watch/contacts/pick");
    }
  };

  const remove = async (id: number, name: string) => {
    const left = (rows?.length ?? 0) - 1;
    const yes = await confirm({
      title: `Remove ${name}?`,
      message:
        left === 0
          ? "The watch has no command to clear this list, so it keeps this contact until you add another."
          : undefined,
      confirmLabel: "Remove",
      destructive: true,
    });
    if (!yes) return;
    try {
      await (await getRepos()).contacts.remove(id);
    } catch {
      toast("Could not remove that contact");
      return;
    }
    await sync();
  };

  return (
    <Screen title={emergency ? "Emergency contact" : "Frequent contacts"} back>
      <ConnectionBanner offlineNote="This list is kept on your phone. Changing it needs the watch, which takes the whole list at once." />
      <Text variant="label" tone="muted">
        {emergency
          ? "The watch can call this person from its SOS function. It holds one."
          : `Shown on the watch for calling. Up to ${limit}.`}
      </Text>
      {rows === undefined && <Skeleton height={96} rounded={radius.card} />}
      {rows?.length === 0 && (
        <EmptyState
          icon={ContactIcon}
          title={emergency ? "No emergency contact" : "No contacts yet"}
          message="Choose from the contacts on this phone."
        />
      )}
      {!!rows?.length && (
        <Section>
          {rows.map((row) => (
            <ListRow
              key={row.id}
              title={row.name}
              subtitle={row.phone}
              right={
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${row.name}`}
                  hitSlop={ICON_HIT_SLOP}
                  disabled={!online}
                  onPress={() => void remove(row.id, row.name)}
                >
                  <Trash2
                    size={iconSize.md}
                    color={online ? colors.danger : colors.textMuted}
                    strokeWidth={ICON_STROKE}
                  />
                </Pressable>
              }
            />
          ))}
        </Section>
      )}
      <View style={{ gap: space.md }}>
        {(emergency || (rows?.length ?? 0) < limit) && (
          <Button
            label={emergency && rows?.length ? "Replace" : "Add from contacts"}
            icon={Plus}
            disabled={!online}
            onPress={add}
          />
        )}
        {!!rows?.length && (
          <Button
            label="Sync to watch"
            variant="secondary"
            busy={syncing}
            disabled={!online}
            onPress={() => void sync()}
          />
        )}
      </View>
    </Screen>
  );
}
