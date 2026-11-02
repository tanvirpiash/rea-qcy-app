/**
 * Every HTTP call in the app is defined here as query options, used through the hooks below or
 * `queryClient.fetchQuery` outside React. Nothing here uploads health data, and nothing calls an
 * analytics endpoint (`public/systemMode`, `public/Keysetting`, `userWatch/setWatchDial` and
 * `userWatch/setFirmwareUpgradeRecord` are left out on purpose).
 */

import {
  infiniteQueryOptions,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  keepPreviousData,
  useQuery,
} from "@tanstack/react-query";
import { File, Paths } from "expo-file-system";

import { BUDS_MODEL_ID, parsePanel, shouldCheckFirmware } from "../protocols/buds";
import type { PanelModel } from "../protocols/buds/panel";
import bundledPanel from "../protocols/buds/panel-32882.json";
import { checkFirmware, parseFirmwareRelease, WATCH_MODEL_ID } from "../protocols/watch";
import { timedFetch } from "./client";
import { type DialFileStore, fetchDialFile } from "./dialFile";
import { type FirmwareVerdict, watchFirmwareParam, watchFirmwareVerdict } from "./firmware";
import { classifyBudsFirmware } from "./budsFirmware";
import { type CityResult, cityQueryLength, citySearchUrl, parseCitySearch } from "./geocoding";
import { cloud, queryClient } from "./instance";
import { PRODUCTS, type ProductKind } from "../data/products";
import type { WeatherBean } from "./weather";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const persist = { persist: true } as const;

export const cloudKeys = {
  watchFirmware: (version: string) => ["firmware", "watch", version] as const,
  budsFirmware: (version: string) => ["firmware", "buds", version] as const,
  weather: (lat: number, lon: number) => ["weather", lat, lon] as const,
  citySearch: (term: string) => ["geocoding", term] as const,
  dialStyles: ["dials", "styles"] as const,
  dialSections: ["dials", "sections"] as const,
  dialList: (styleType: number) => ["dials", "list", styleType] as const,
  controlPanel: (version: string) => ["panel", version] as const,
  productList: ["products", "list"] as const,
};

// ---- Firmware: display only, the app never flashes ----

export interface FirmwareStatus {
  current: string;
  latest: string;
  updateAvailable: boolean;
  remarks: string;
  /** `upToDate` needs a release record to compare with, see cloud/firmware.ts. */
  verdict?: FirmwareVerdict;
}

/** `verdict` decides what the UI may claim: `updateAvailable: false` alone is not "up to date". */
export interface BudsFirmwareStatus extends FirmwareStatus {
  verdict: FirmwareVerdict;
}

export const watchFirmwareQuery = (current: string, deviceName: string) =>
  queryOptions({
    queryKey: cloudKeys.watchFirmware(current),
    enabled: current !== "",
    staleTime: 6 * HOUR,
    meta: persist,
    queryFn: async ({ signal }): Promise<FirmwareStatus> => {
      const data = await cloud.data<unknown>({
        host: "watch",
        path: "public/getFirmwareVersion",
        query: {
          flagId: PRODUCTS.watch.flageId,
          modelId: WATCH_MODEL_ID,
          type: 2,
          currentVersion: watchFirmwareParam(current),
          versionName: deviceName,
        },
        signal,
      });
      const release = parseFirmwareRelease(data);
      const verdict = watchFirmwareVerdict(current, release);
      return {
        ...checkFirmware(current, release),
        updateAvailable: verdict === "updateAvailable",
        verdict,
      };
    },
  });

export const budsFirmwareQuery = (current: string) =>
  queryOptions({
    queryKey: cloudKeys.budsFirmware(current),
    enabled: current !== "" && shouldCheckFirmware(current),
    staleTime: 6 * HOUR,
    meta: persist,
    queryFn: async ({ signal }): Promise<BudsFirmwareStatus> => {
      const data = await cloud.data<unknown>({
        host: "content",
        path: "earphoneoOta/findEarphoneoOta",
        json: { firmwareVersion: current, modelId: BUDS_MODEL_ID },
        signal,
      });
      const { verdict, latest, remarks } = classifyBudsFirmware(current, data);
      return { current, latest, remarks, verdict, updateAvailable: verdict === "updateAvailable" };
    },
  });

export const useWatchFirmware = (current: string, deviceName: string) =>
  useQuery(watchFirmwareQuery(current, deviceName));

export const useBudsFirmware = (current: string) => useQuery(budsFirmwareQuery(current));

// ---- Weather ----

/** 0.01 degrees is about 1 km, more than the server's own grid needs. */
const coarse = (value: number) => Math.round(value * 100) / 100;

/** `source` 1 is the UI, 2 is a watch-requested sync. Vendor UI cache is 30 minutes. */
export const weatherQuery = (latitude: number, longitude: number, source: 1 | 2 = 1) => {
  const lat = coarse(latitude);
  const lon = coarse(longitude);
  return queryOptions({
    queryKey: cloudKeys.weather(lat, lon),
    staleTime: 30 * MINUTE,
    meta: persist,
    queryFn: ({ signal }) =>
      cloud.data<WeatherBean>({
        host: "watch",
        path: "watch_weather/findWatchWeathers",
        query: { locationId: `${lon},${lat}`, modelId: WATCH_MODEL_ID, source },
        signal,
      }),
  });
};

/** For the place in settings. Disabled until one is chosen. */
export const useWeather = (place: { latitude: number; longitude: number } | null) =>
  useQuery({
    ...weatherQuery(place?.latitude ?? 0, place?.longitude ?? 0),
    enabled: place !== null,
  });

const CITY_SEARCH_DEADLINE_MS = 15_000;

/** Open-Meteo, keyless, not a QCY host, so it skips the session client. `term` is debounced. */
export const useCitySearch = (term: string) =>
  useQuery({
    queryKey: cloudKeys.citySearch(term),
    enabled: cityQueryLength(term),
    staleTime: HOUR,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }): Promise<CityResult[]> => {
      const { status, body } = await timedFetch(
        fetch,
        citySearchUrl(term),
        {},
        CITY_SEARCH_DEADLINE_MS,
        signal,
      );
      if (status < 200 || status >= 300) throw new Error(`HTTP ${status}`);
      return parseCitySearch(body);
    },
  });

// ---- Online dials ----

export interface DialStyle {
  styleType: number;
  styleName: string;
}

export interface DialCard {
  id: number;
  name: string;
  desc?: string;
  /** Binary file for `WatchClient.installWatchFace`. */
  url: string;
  preview: string;
  previewImg?: string;
  resolution: string;
  chip?: string;
  /** Text such as `254.32KB   `. */
  fileSize: string;
  downloads?: number;
  used?: number;
  modelId: string;
  modelName?: string;
  styleName?: string;
  styleType: number;
  type?: number;
  sortPage?: number;
  status?: number;
}

export interface DialSection {
  name: string;
  type: number;
  faceList: DialCard[];
}

const DIAL_PAGE_SIZE = 21;
/** Vendor cache TTL, 259200 s. */
const DIAL_STALE_MS = 72 * HOUR;

export const dialStylesQuery = () =>
  queryOptions({
    queryKey: cloudKeys.dialStyles,
    staleTime: DIAL_STALE_MS,
    meta: persist,
    queryFn: async ({ signal }) =>
      (await cloud.data<DialStyle[]>({
        host: "watch",
        path: "userWatch/getStyleNameList",
        signal,
      })) ?? [],
  });

export const dialSectionsQuery = () =>
  queryOptions({
    queryKey: cloudKeys.dialSections,
    staleTime: DIAL_STALE_MS,
    meta: persist,
    queryFn: async ({ signal }) =>
      (await cloud.data<DialSection[]>({
        host: "watch",
        path: "userWatch/getWatchDialListByTypeNew",
        query: { modelId: WATCH_MODEL_ID },
        signal,
      })) ?? [],
  });

export const dialListQuery = (styleType: number) =>
  infiniteQueryOptions({
    queryKey: cloudKeys.dialList(styleType),
    staleTime: DIAL_STALE_MS,
    initialPageParam: 1,
    queryFn: async ({ pageParam, signal }) => {
      const page = await cloud.request<DialCard[]>({
        host: "watch",
        path: "userWatch/getWatchDialListByType",
        query: { modelId: WATCH_MODEL_ID, styleType, pageSize: DIAL_PAGE_SIZE, pageNum: pageParam },
        signal,
      });
      return { rows: page.rows ?? [], total: page.total ?? 0 };
    },
    getNextPageParam: (last, pages) =>
      pages.length * DIAL_PAGE_SIZE < last.total ? pages.length + 1 : undefined,
  });

/** Cloud records for faces the watch reports. Unknown ids are simply absent. */
export const dialsByIdsQuery = (ids: readonly string[]) =>
  queryOptions({
    queryKey: ["dials", "ids", ...ids] as const,
    enabled: ids.length > 0,
    staleTime: DIAL_STALE_MS,
    meta: persist,
    queryFn: async ({ signal }) =>
      (await cloud.data<DialCard[]>({
        host: "watch",
        path: "userWatch/getWatchDialIds",
        query: { modelId: WATCH_MODEL_ID, ids: ids.join(",") },
        signal,
      })) ?? [],
  });

export const useDialsByIds = (ids: readonly string[]) => useQuery(dialsByIdsQuery(ids));

/** Help page for call reminders. Null when the server has none. */
export const useCallGuide = () =>
  useQuery({
    queryKey: ["callGuide"],
    staleTime: 24 * HOUR,
    meta: persist,
    queryFn: ({ signal }) =>
      cloud.data<string>({
        host: "watch",
        path: "public/getCallerReminderGuide",
        query: { modelId: WATCH_MODEL_ID },
        signal,
      }),
  });

export const useDialStyles = () => useQuery(dialStylesQuery());
export const useDialSections = () => useQuery(dialSectionsQuery());
export const useDialList = (styleType: number) => useInfiniteQuery(dialListQuery(styleType));

const DIAL_DOWNLOAD_DEADLINE_MS = 2 * MINUTE;

const cacheFile = (name: string) => new File(Paths.cache, name);

const dialFiles: DialFileStore = {
  read: async (name) => {
    const file = cacheFile(name);
    return file.exists ? file.bytes() : null;
  },
  remove: (name) => {
    const file = cacheFile(name);
    if (file.exists) file.delete();
  },
  promote: (from, to) => cacheFile(from).move(cacheFile(to)),
  download: async (url, to, signal) => {
    await File.downloadFileAsync(url, cacheFile(to), { idempotent: true, signal });
  },
};

/**
 * Resolves with the dial file, ready for `installWatchFace`. The file host is http only.
 * `dial-v2-`: files saved under the old name may be partial, see cloud/dialFile.ts.
 */
export const useDialDownload = () =>
  useMutation({
    mutationFn: (dial: Pick<DialCard, "id" | "url">): Promise<Uint8Array> =>
      fetchDialFile(
        dialFiles,
        `dial-v2-${dial.id}.bin`,
        `dial-v2-${dial.id}.part`,
        dial.url,
        DIAL_DOWNLOAD_DEADLINE_MS,
      ),
  });

// ---- Control panel: the capture is the fallback, the server result replaces it ----

export const controlPanelQuery = (firmwareVersion: string) =>
  queryOptions({
    queryKey: cloudKeys.controlPanel(firmwareVersion),
    staleTime: 24 * HOUR,
    meta: persist,
    initialData: bundledPanel as unknown,
    // Epoch: counts as stale, so a refresh runs, and a failed one leaves the capture in place.
    initialDataUpdatedAt: 0,
    queryFn: async ({ signal }): Promise<unknown> => {
      const data = await cloud.data<{ controlPanel?: unknown }>({
        host: "watch",
        path: "product/findControlPanels",
        form: { modelId: BUDS_MODEL_ID, firmwareVersion },
        signal,
      });
      return data?.controlPanel ? { data } : bundledPanel;
    },
    select: parsePanel,
  });

/** Always a PanelModel. The device manager calls this, so the client and screens share one. */
export async function fetchControlPanel(firmwareVersion: string): Promise<PanelModel> {
  const raw = await queryClient
    .fetchQuery(controlPanelQuery(firmwareVersion))
    .catch(() => bundledPanel as unknown);
  return parsePanel(raw);
}

// ---- Product data ----

/**
 * The live list is a password-protected ZIP. The two entries we need are bundled, so this only
 * reports the list URL: a new URL means a newer product list exists than the capture.
 */
export const productListQuery = () =>
  queryOptions({
    queryKey: cloudKeys.productList,
    staleTime: 24 * HOUR,
    meta: persist,
    queryFn: async ({ signal }) =>
      (
        await cloud.data<{ product?: string }>({
          host: "watch",
          path: "product/findProductList",
          json: {},
          signal,
        })
      )?.product ?? null,
  });

/** Bundled, works offline. `listUrl` is informational. */
export function useProduct<K extends ProductKind>(kind: K) {
  const { data: listUrl = null } = useQuery(productListQuery());
  return { product: PRODUCTS[kind], listUrl };
}

export const fetchWeather = (latitude: number, longitude: number, force: boolean) =>
  queryClient.fetchQuery({
    ...weatherQuery(latitude, longitude, 2),
    staleTime: force ? 0 : 30 * MINUTE,
  });
