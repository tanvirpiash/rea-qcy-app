/** City search for the weather place. Pure. The request itself is in queries.ts. */

const SEARCH_URL = "https://geocoding-api.open-meteo.com/v1/search";
const MIN_QUERY_LENGTH = 2;
const RESULT_COUNT = 10;

export interface CityResult {
  id: string;
  name: string;
  /** First-level region, such as a state. Empty when the service has none. */
  region: string;
  country: string;
  latitude: number;
  longitude: number;
}

export const cityQueryLength = (term: string): boolean => term.trim().length >= MIN_QUERY_LENGTH;

export const citySearchUrl = (term: string): string =>
  `${SEARCH_URL}?name=${encodeURIComponent(term.trim())}&count=${RESULT_COUNT}&language=en&format=json`;

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** A search with no match has no `results` key at all. */
export function parseCitySearch(json: unknown): CityResult[] {
  const results = (json as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) return [];
  return results.flatMap((row: Record<string, unknown> | null, index) => {
    const { name, latitude, longitude } = row ?? {};
    if (typeof name !== "string" || typeof latitude !== "number" || typeof longitude !== "number")
      return [];
    return [
      {
        id: String(row?.id ?? index),
        name,
        region: text(row?.admin1),
        country: text(row?.country),
        latitude,
        longitude,
      },
    ];
  });
}

/** "Bavaria, Germany": the line under the city name. */
export const placeSubtitle = (place: { region: string; country: string }): string =>
  [place.region, place.country].filter(Boolean).join(", ");
