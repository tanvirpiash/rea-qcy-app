import { AppWindow, Search } from "lucide-react-native";
import { useEffect, useState } from "react";
import { FlatList, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { type InstalledApp, notifications } from "../../../../modules/qcy-native";
import {
  EmptyState,
  Skeleton,
  SwitchRow,
  TextField,
  toast,
  ListHeaderBar,
} from "../../../components";
import { getRepos } from "../../../db";
import { useNotificationApps } from "../../../db/hooks";
import { getDeviceManager } from "../../../devices";
import { GUTTER, space, useTheme } from "../../../theme";
import { AppIcon } from "./Notifications";

/** Apps not on the bundled list. On adds a custom row, off removes it. */
export function OtherApps() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const rows = useNotificationApps();
  const [apps, setApps] = useState<InstalledApp[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  useEffect(() => {
    notifications
      .getInstalledApps()
      .then(setApps)
      .catch(() => setFailed(true));
  }, []);

  const toggle = async (app: InstalledApp, on: boolean) => {
    try {
      const { notificationApps } = await getRepos();
      if (on) await notificationApps.addCustom(app.package, app.label);
      else await notificationApps.remove(app.package);
      await (await getDeviceManager()).applyNotificationFilter();
    } catch {
      toast("Could not save");
    }
  };

  const bundled = new Set(rows?.filter((r) => !r.custom).map((r) => r.package));
  const custom = new Set(rows?.filter((r) => r.custom).map((r) => r.package));
  const query = search.trim().toLowerCase();
  const shown = apps?.filter(
    (a) => !bundled.has(a.package) && (!query || a.label.toLowerCase().includes(query)),
  );
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ListHeaderBar title="Add an app" />
      <View style={{ paddingHorizontal: GUTTER, paddingBottom: space.sm }}>
        <TextField
          onBackground
          icon={Search}
          accessibilityLabel="Search apps"
          placeholder="Search"
          value={search}
          onChangeText={setSearch}
        />
      </View>
      {!shown && !failed && (
        <View style={{ padding: GUTTER, gap: space.md }}>
          <Skeleton height={48} />
          <Skeleton height={48} />
        </View>
      )}
      <FlatList
        data={shown}
        keyExtractor={(app) => app.package}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: GUTTER,
          paddingBottom: insets.bottom + space.xxl,
        }}
        ListEmptyComponent={
          shown || failed ? (
            <EmptyState
              icon={AppWindow}
              title={failed ? "Could not list your apps" : "No apps found"}
            />
          ) : undefined
        }
        renderItem={({ item }) => (
          <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
            <AppIcon pkg={item.package} />
            <View style={{ flex: 1 }}>
              <SwitchRow
                title={item.label}
                value={custom.has(item.package)}
                onChange={(on) => void toggle(item, on)}
              />
            </View>
          </View>
        )}
      />
    </View>
  );
}
