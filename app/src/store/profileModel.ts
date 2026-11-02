import { GENDER, type UserProfile } from "../protocols/watch";

export type Gender = "male" | "female";

/** Canonical units. How a value is displayed depends on `units` in settings, not on the data. */
export interface UserProfileState {
  nickname: string;
  avatarUri: string | null;
  gender: Gender;
  /** yyyyMMdd. */
  birthDate: string;
  heightCm: number;
  weightKg: number;
  /** Set once the user filled the profile after the first bind. */
  completed: boolean;
}

export const DEFAULT_PROFILE: UserProfileState = {
  nickname: "",
  avatarUri: null,
  gender: "male",
  birthDate: "20000101",
  heightCm: 170,
  weightKg: 65,
  completed: false,
};

/** What a person can be. Saved values and everything sent to the watch stay inside these. */
export const HEIGHT_RANGE_CM = { min: 100, max: 230 } as const;
export const WEIGHT_RANGE_KG = { min: 20, max: 200 } as const;

const clamp = (value: number, range: { min: number; max: number }) =>
  Math.min(range.max, Math.max(range.min, value));

const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const validBirth = (value: unknown): value is string => {
  if (typeof value !== "string" || !/^\d{8}$/.test(value)) return false;
  const month = Number(value.slice(4, 6));
  const day = Number(value.slice(6, 8));
  return month >= 1 && month <= 12 && day >= 1 && day <= 31;
};

/** The saved fields worth keeping. Whatever else was stored falls back to the defaults. */
export function sanitizeProfile(stored: unknown): Partial<UserProfileState> {
  const s = (typeof stored === "object" && stored !== null ? stored : {}) as Record<
    string,
    unknown
  >;
  const out: Partial<UserProfileState> = {};
  if (typeof s.nickname === "string") out.nickname = s.nickname;
  if (typeof s.avatarUri === "string" || s.avatarUri === null) out.avatarUri = s.avatarUri;
  if (s.gender === "male" || s.gender === "female") out.gender = s.gender;
  if (validBirth(s.birthDate)) out.birthDate = s.birthDate;
  if (isNumber(s.heightCm)) out.heightCm = clamp(s.heightCm, HEIGHT_RANGE_CM);
  if (isNumber(s.weightKg)) out.weightKg = clamp(s.weightKg, WEIGHT_RANGE_KG);
  if (typeof s.completed === "boolean") out.completed = s.completed;
  return out;
}

const FALLBACK_AGE = 20;

export function ageOf(birthDate: string, currentYear: number): number {
  const age = currentYear - Number(birthDate.slice(0, 4));
  return Number.isFinite(age) && age > 0 && age <= 120 ? age : FALLBACK_AGE;
}

export function toWatchProfile(p: UserProfileState, currentYear: number): UserProfile {
  const birth = validBirth(p.birthDate) ? p.birthDate : DEFAULT_PROFILE.birthDate;
  const height = isNumber(p.heightCm) ? p.heightCm : DEFAULT_PROFILE.heightCm;
  const weight = isNumber(p.weightKg) ? p.weightKg : DEFAULT_PROFILE.weightKg;
  return {
    gender: p.gender === "female" ? GENDER.female : GENDER.male,
    age: ageOf(birth, currentYear),
    heightCm: Math.round(clamp(height, HEIGHT_RANGE_CM)),
    weightKg: Math.round(clamp(weight, WEIGHT_RANGE_KG)),
    birthYear: Number(birth.slice(0, 4)),
    birthMonth: Number(birth.slice(4, 6)),
    birthDay: Number(birth.slice(6, 8)),
  };
}
