import { useRouter } from "expo-router";
import { CloudOff, MapPin } from "lucide-react-native";
import { RefreshControl, ScrollView, View } from "react-native";

import { useWeather } from "@/cloud";
import {
  Card,
  EmptyState,
  ListRow,
  Screen,
  Skeleton,
  Text,
  Section,
  SectionTitle,
  useRefreshColors,
} from "@/components";
import { weatherView } from "@/features/health/model/weatherView";
import { WeatherIcon } from "@/features/health/today/WeatherIcon";
import { useNow } from "@/lib/useNow";
import { useSettingsStore } from "@/store";
import { iconSize, radius, space } from "@/theme";

const HOURLY_TICK_MS = 60_000;

export default function WeatherScreen() {
  const refreshColors = useRefreshColors();
  const router = useRouter();
  const fahrenheit = useSettingsStore((s) => s.fahrenheit);
  const place = useSettingsStore((s) => s.weatherPlace);
  const { data, isPending, isRefetching, refetch } = useWeather(place);
  const nowMs = useNow(HOURLY_TICK_MS);
  const view = weatherView(data, { fahrenheit, nowMs });
  const changePlace = () => router.push("/metric/weather-location");

  if (!place) {
    return (
      <Screen title="Weather" back>
        <EmptyState
          icon={MapPin}
          title="Set location"
          message="Choose a city for weather here and on your watch."
          actionLabel="Set location"
          onAction={changePlace}
        />
      </Screen>
    );
  }
  if (isPending) {
    return (
      <Screen title={place.name} back>
        <Skeleton height={120} rounded={radius.card} />
        <Skeleton height={96} rounded={radius.card} />
        <Skeleton height={240} rounded={radius.card} />
      </Screen>
    );
  }
  if (!view) {
    return (
      <Screen title={place.name} back>
        <EmptyState
          icon={CloudOff}
          title="No weather right now"
          message="Check your connection and try again."
          actionLabel="Try again"
          onAction={() => void refetch()}
        />
        <Section>
          <ListRow title="Change location" icon={MapPin} onPress={changePlace} />
        </Section>
      </Screen>
    );
  }
  return (
    <Screen
      title={place.name}
      back
      refreshControl={
        <RefreshControl
          {...refreshColors}
          refreshing={isRefetching}
          onRefresh={() => void refetch()}
        />
      }
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.lg }}>
        <View style={{ flex: 1 }}>
          <Text variant="display" numeric>
            {view.temp}
          </Text>
          <Text tone="muted">{view.text}</Text>
          {view.high && view.low && (
            <Text variant="label" tone="muted" numeric>
              High {view.high} · Low {view.low}
            </Text>
          )}
        </View>
        <WeatherIcon kind={view.kind} size={iconSize.hero} />
      </View>
      {view.hours.length > 0 && (
        <Card style={{ paddingHorizontal: 0 }}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={{ flexDirection: "row", gap: space.xl, paddingHorizontal: space.lg }}>
              {view.hours.map((hour) => (
                <View key={hour.key} style={{ alignItems: "center", gap: space.xs }}>
                  <Text variant="caption" tone="muted" numeric>
                    {hour.label}
                  </Text>
                  <WeatherIcon kind={hour.kind} />
                  <Text variant="label" numeric>
                    {hour.temp}
                  </Text>
                </View>
              ))}
            </View>
          </ScrollView>
        </Card>
      )}
      {view.days.length > 0 && (
        <>
          <SectionTitle>This week</SectionTitle>
          <Card style={{ gap: space.md }}>
            {view.days.map((day) => (
              <View
                key={day.key}
                style={{ flexDirection: "row", alignItems: "center", gap: space.md }}
              >
                <WeatherIcon kind={day.kind} />
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1}>{day.label}</Text>
                  <Text variant="label" tone="muted" numberOfLines={1}>
                    {day.text}
                  </Text>
                </View>
                <Text numeric>
                  {day.low} – {day.high}
                </Text>
              </View>
            ))}
          </Card>
        </>
      )}
      {view.facts.length > 0 && (
        <Card style={{ flexDirection: "row", flexWrap: "wrap", rowGap: space.lg }}>
          {view.facts.map((f) => (
            <View key={f.label} style={{ width: "50%" }}>
              <Text variant="label" tone="muted">
                {f.label}
              </Text>
              <Text numeric>{f.value}</Text>
            </View>
          ))}
        </Card>
      )}
      <Section>
        <ListRow title="Location" value={place.name} icon={MapPin} onPress={changePlace} />
      </Section>
    </Screen>
  );
}
