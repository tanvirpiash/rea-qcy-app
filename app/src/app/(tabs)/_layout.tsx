import { Tabs } from "expo-router/js-tabs";

import { ErrorScreen, TabBar } from "@/components";

export const ErrorBoundary = ErrorScreen;

export default function TabsLayout() {
  return (
    <Tabs tabBar={(props) => <TabBar {...props} />} screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="index" />
      <Tabs.Screen name="devices" />
      <Tabs.Screen name="me" />
    </Tabs>
  );
}
