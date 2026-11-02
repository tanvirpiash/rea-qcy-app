import { Contact, ContactField, requestPermissionsAsync } from "expo-contacts/next";
import { useNavigation, useRouter } from "expo-router";
import { Check, Contact as ContactIcon, Search } from "lucide-react-native";
import { useEffect, useState } from "react";
import { AppState, FlatList, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  Button,
  EmptyState,
  Skeleton,
  Text,
  TextField,
  toast,
  ListScreen,
} from "../../../components";
import { getRepos } from "../../../db";
import { useContacts } from "../../../db/hooks";
import { S7_CAPABILITIES } from "../../../protocols/watch";
import { GUTTER, ICON_STROKE, iconSize, ROW_HEIGHT, space, useTheme } from "../../../theme";
import { goBack } from "../../../lib/goBack";
import { withBusy } from "../../../lib/withBusy";
import { DeviceNotice } from "../../devices/DeviceLink";
import { openAppInfo } from "../../me/permissionActions";
import { cleanPhone } from "../format";
import { useWatchOnline } from "../session";
import { syncContactList } from "./Contacts";

interface DeviceContact {
  key: string;
  name: string;
  phone: string;
}

const LIMIT = S7_CAPABILITIES.limits.contacts;

async function loadDeviceContacts(): Promise<DeviceContact[]> {
  const all = await Contact.getAllDetails([ContactField.FULL_NAME, ContactField.PHONES]);
  return (
    all
      .flatMap((c) => {
        const phone = cleanPhone(c.phones?.[0]?.number ?? "");
        return phone ? [{ key: phone, name: c.fullName ?? phone, phone }] : [];
      })
      .sort((a, b) => a.name.localeCompare(b.name, "en"))
      // Two cards with one number: the phone number is the list key and the watch's identity.
      .filter((contact, index, all) => all.findIndex((c) => c.key === contact.key) === index)
  );
}

function toggled(chosen: Record<string, DeviceContact>, contact: DeviceContact) {
  if (!chosen[contact.key]) return { ...chosen, [contact.key]: contact };
  const rest = { ...chosen };
  delete rest[contact.key];
  return rest;
}

/** Several at once: one system picker per contact would be a long way to reach 100. */
export function PickContacts() {
  const router = useRouter();
  const navigation = useNavigation();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const online = useWatchOnline();
  const existing = useContacts("favorite");
  const [contacts, setContacts] = useState<DeviceContact[] | null>(null);
  const [state, setState] = useState<"loading" | "denied" | "failed" | "ready">("loading");
  const [chosen, setChosen] = useState<Record<string, DeviceContact>>({});
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  /** Android stopped showing the prompt, so asking again would do nothing. */
  const [blocked, setBlocked] = useState(false);

  const load = async () => {
    setState("loading");
    try {
      const { granted, canAskAgain } = await requestPermissionsAsync();
      if (!granted) {
        setBlocked(!canAskAgain);
        setState("denied");
        return;
      }
      setContacts(await loadDeviceContacts());
      setState("ready");
    } catch {
      setState("failed");
    }
  };
  useEffect(() => {
    void load();
  }, []);
  useEffect(() => {
    // Android will not prompt, so the only way forward is app info, and back from there is here.
    if (state !== "denied" || !blocked) return;
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") void load();
    });
    return () => subscription.remove();
  }, [state, blocked]);

  const have = new Set(existing?.map((c) => c.phone));
  const room = LIMIT - have.size;
  const count = Object.keys(chosen).length;
  const query = search.trim().toLowerCase();
  const shown = contacts?.filter(
    (c) => !have.has(c.phone) && (!query || c.name.toLowerCase().includes(query)),
  );

  const toggle = (contact: DeviceContact) => {
    if (!chosen[contact.key] && count >= room) {
      toast(`The watch holds ${LIMIT} contacts`);
      return;
    }
    setChosen((current) => toggled(current, contact));
  };

  const save = () =>
    withBusy(setSaving, async () => {
      try {
        const repos = await getRepos();
        await repos.contacts.addMany("favorite", Object.values(chosen));
        const sent = await syncContactList("favorite");
        if (!sent) toast("Saved on this phone. Use Sync to watch once it reconnects.");
        if (navigation.isFocused()) goBack(router);
      } catch {
        toast("Could not save these contacts");
      }
    });

  return (
    <ListScreen title={count > 0 ? `${count} selected` : "Choose contacts"}>
      {state === "ready" && (
        <View style={{ paddingHorizontal: GUTTER, paddingBottom: space.sm }}>
          <TextField
            onBackground
            icon={Search}
            accessibilityLabel="Search contacts"
            placeholder="Search"
            value={search}
            onChangeText={setSearch}
          />
        </View>
      )}
      {state === "loading" && (
        <View style={{ padding: GUTTER, gap: space.md }}>
          <Skeleton height={48} />
          <Skeleton height={48} />
        </View>
      )}
      {(state === "denied" || state === "failed") && (
        <View style={{ padding: GUTTER }}>
          <EmptyState
            icon={ContactIcon}
            title={state === "denied" ? "Contacts access needed" : "Could not read contacts"}
            message={blocked ? "Turn on Contacts in app info, then come back." : undefined}
            actionLabel={blocked ? "Open app info" : "Try again"}
            onAction={() => void (blocked ? openAppInfo() : load())}
          />
        </View>
      )}
      {state === "ready" && (
        <FlatList
          style={{ flex: 1 }}
          data={shown}
          keyExtractor={(c) => c.key}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{
            paddingHorizontal: GUTTER,
            paddingBottom: count > 0 ? space.lg : insets.bottom + space.xxl,
          }}
          ListEmptyComponent={<EmptyState icon={ContactIcon} title="No contacts found" />}
          renderItem={({ item }) => {
            const selected = !!chosen[item.key];
            return (
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: selected }}
                onPress={() => toggle(item)}
                style={{
                  minHeight: ROW_HEIGHT,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: space.md,
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1}>{item.name}</Text>
                  <Text variant="label" tone="muted" numeric>
                    {item.phone}
                  </Text>
                </View>
                {selected && (
                  <Check size={iconSize.lg} color={colors.accent} strokeWidth={ICON_STROKE} />
                )}
              </Pressable>
            );
          }}
        />
      )}
      {count > 0 && (
        <View
          style={{
            paddingHorizontal: GUTTER,
            paddingTop: space.md,
            paddingBottom: insets.bottom + space.xxl,
            gap: space.md,
          }}
        >
          <DeviceNotice kind="watch" note="Your selection stays here until it reconnects." />
          <Button
            label={`Add ${count} to watch`}
            busy={saving}
            disabled={!online}
            onPress={() => void save()}
          />
        </View>
      )}
    </ListScreen>
  );
}
