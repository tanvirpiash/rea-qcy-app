import { expect, test } from "bun:test";

import { cityQueryLength, citySearchUrl, parseCitySearch, placeSubtitle } from "../geocoding";

test("request has the documented shape and encodes the name", () => {
  expect(citySearchUrl(" São Paulo ")).toBe(
    "https://geocoding-api.open-meteo.com/v1/search?name=S%C3%A3o%20Paulo&count=10&language=en&format=json",
  );
});

test("one letter is not a search", () => {
  expect(cityQueryLength(" a ")).toBe(false);
  expect(cityQueryLength("ab")).toBe(true);
});

test("results keep name, region, country and coordinates", () => {
  const rows = parseCitySearch({
    results: [
      {
        id: 1,
        name: "Dhaka",
        admin1: "Dhaka Division",
        country: "Bangladesh",
        latitude: 23.7,
        longitude: 90.4,
      },
      { id: 2, name: "No coordinates" },
    ],
  });
  expect(rows).toEqual([
    {
      id: "1",
      name: "Dhaka",
      region: "Dhaka Division",
      country: "Bangladesh",
      latitude: 23.7,
      longitude: 90.4,
    },
  ]);
});

test("no match has no results key", () => {
  expect(parseCitySearch({ generationtime_ms: 1 })).toEqual([]);
  expect(parseCitySearch(null)).toEqual([]);
});

test("subtitle skips a missing region", () => {
  expect(placeSubtitle({ region: "", country: "Japan" })).toBe("Japan");
  expect(placeSubtitle({ region: "Bavaria", country: "Germany" })).toBe("Bavaria, Germany");
});

test("a malformed row is skipped rather than failing the whole search", () => {
  const rows = [null, { name: "Dhaka", latitude: 23.7, longitude: 90.4 }];
  expect(parseCitySearch({ results: rows }).map((city) => city.name)).toEqual(["Dhaka"]);
});
