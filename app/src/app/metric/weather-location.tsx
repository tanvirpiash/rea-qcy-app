import { useRouter } from "expo-router";
import { CloudOff, MapPin, Search, X } from "lucide-react-native";
import { useState } from "react";

import { cityQueryLength, type CityResult, placeSubtitle, useCitySearch } from "@/cloud";
import {
  Button,
  EmptyState,
  ErrorScreen,
  ListRow,
  Screen,
  Skeleton,
  Text,
  Section,
  TextField,
} from "@/components";
import { goBack } from "@/lib/goBack";
import { haptic } from "@/lib/haptics";
import { useDebounced } from "@/lib/useDebounced";
import { useSettingsStore } from "@/store";
import { radius } from "@/theme";

export const ErrorBoundary = ErrorScreen;

const SEARCH_DELAY_MS = 350;

export default function WeatherLocation() {
  const router = useRouter();
  const place = useSettingsStore((s) => s.weatherPlace);
  const update = useSettingsStore((s) => s.update);
  const [text, setText] = useState("");
  const term = useDebounced(text, SEARCH_DELAY_MS).trim();
  const { data, isFetching, isError, refetch } = useCitySearch(term);
  const searching = cityQueryLength(term);

  const choose = (city: CityResult) => {
    const { name, region, country, latitude, longitude } = city;
    update({ weatherPlace: { name, region, country, latitude, longitude } });
    haptic.success();
    goBack(router);
  };

  return (
    <Screen title="Weather location" back>
      <TextField
        onBackground
        icon={Search}
        accessibilityLabel="Search for a city"
        autoCorrect={false}
        autoFocus
        placeholder="Search for a city"
        returnKeyType="search"
        value={text}
        onChangeText={setText}
      />
      {!searching && place && (
        <Section>
          <ListRow title={place.name} subtitle={placeSubtitle(place)} icon={MapPin} />
        </Section>
      )}
      {!searching && place && (
        <Button
          label="Clear location"
          icon={X}
          variant="secondary"
          onPress={() => update({ weatherPlace: null })}
        />
      )}
      {!searching && !place && (
        <Text tone="muted">Choose the city for weather here and on your watch.</Text>
      )}
      {searching && isError && !data && (
        <EmptyState
          icon={CloudOff}
          title="Search failed"
          message="Check your connection and try again."
          actionLabel="Try again"
          onAction={() => void refetch()}
        />
      )}
      {searching && !isError && !data && isFetching && (
        <Skeleton height={160} rounded={radius.card} />
      )}
      {searching && data?.length === 0 && !isFetching && (
        <EmptyState icon={Search} title="No places found" message="Check the spelling." />
      )}
      {searching && data && data.length > 0 && (
        <Section>
          {data.map((city) => (
            <ListRow
              key={city.id}
              title={city.name}
              subtitle={placeSubtitle(city)}
              onPress={() => choose(city)}
            />
          ))}
        </Section>
      )}
    </Screen>
  );
}
