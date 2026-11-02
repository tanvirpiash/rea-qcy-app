import { File, Paths } from "expo-file-system";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { useRouter } from "expo-router";
import { Camera } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import {
  BarChart,
  Button,
  Card,
  ListRow,
  Screen,
  SegmentedControl,
  Text,
  toast,
  toastOnFailure,
  Section,
  SectionTitle,
  TextField,
  useOpenCount,
  useUnsavedGuard,
} from "@/components";
import { getRepos } from "@/db";
import { useWeightRecords } from "@/db/hooks";
import { OfflineNote } from "@/features/devices/DeviceLink";
import { useToday } from "@/features/health/hooks";
import { dayLabel, fullDate, shortDay, weightText } from "@/features/health/model/format";
import { DateSheet, Stepper, useOpen } from "@/features/health/ui";
import {
  BMI_LABEL,
  birthBounds,
  heightBounds,
  heightFromInput,
  heightInput,
  NICKNAME_MAX,
  type ProfileForm,
  profileFormChanged,
  weightBounds,
  weightFromInput,
  weightInput,
} from "@/features/me/model/profile";
import { addDays, bmi, bmiCategory } from "@/health";
import { goBack } from "@/lib/goBack";
import { haptic } from "@/lib/haptics";
import { type Gender, useProfileStore, useSettingsStore } from "@/store";
import { ICON_STROKE, iconSize, radius, space, useTheme } from "@/theme";

const GENDERS = [
  { value: "female", label: "Female" },
  { value: "male", label: "Male" },
] as const;

const AVATAR = 96;
const WEIGHT_HISTORY_DAYS = 120;

/** Best effort: a stray photo costs a little space and nothing else. */
function deleteAvatar(uri: string) {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Nothing to tell the user.
  }
}

export default function Profile() {
  const router = useRouter();
  const { colors } = useTheme();
  const today = useToday();
  // What the form opened with. Nothing else writes the profile while this screen is open.
  const [saved] = useState(useProfileStore.getState);
  const updateProfile = useProfileStore((s) => s.update);
  const units = useSettingsStore((s) => s.units);
  const [nickname, setNickname] = useState(saved.nickname);
  const [gender, setGender] = useState<Gender>(saved.gender);
  const [birthDate, setBirthDate] = useState(saved.birthDate);
  const [height, setHeight] = useState(() => heightInput(saved.heightCm, units));
  const [weight, setWeight] = useState(() => weightInput(saved.weightKg, units));
  const [avatarUri, setAvatarUri] = useState(saved.avatarUri);
  const form: ProfileForm = { nickname, gender, birthDate, height, weight, avatarUri };
  const [opened] = useState(form);
  const leave = useUnsavedGuard(profileFormChanged(form, opened));
  /** The photo picked here and not saved yet. */
  const picked = useRef<string | null>(null);
  useEffect(
    () => () => {
      const photo = picked.current;
      if (photo && photo !== useProfileStore.getState().avatarUri) deleteAvatar(photo);
    },
    [],
  );
  const birth = useOpen();
  const bounds = birthBounds(today);
  const birthOpened = useOpenCount(birth.open);
  /** Save goes back afterwards, so a double tap would leave this screen twice. */
  const saving = useRef(false);
  const records = useWeightRecords(addDays(today, -WEIGHT_HISTORY_DAYS), today);
  const heightLimits = heightBounds(units);
  const weightLimits = weightBounds(units);
  const heightCm = heightFromInput(height, units, saved.heightCm);
  const weightKg = weightFromInput(weight, units);
  const bmiValue = bmi(heightCm, weightKg);

  const pickPhoto = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: "images",
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.8,
    });
    const asset = result.assets?.[0];
    if (result.canceled || !asset) return;
    try {
      // The picker's copy lives in the cache, which Android may clear.
      const target = new File(Paths.document, `avatar-${Date.now()}.jpg`);
      await new File(asset.uri).copy(target);
      if (picked.current) deleteAvatar(picked.current);
      picked.current = target.uri;
      setAvatarUri(target.uri);
    } catch {
      toast("Could not use that photo");
    }
  };

  const save = async () => {
    if (saving.current) return;
    saving.current = true;
    updateProfile({
      nickname: nickname.trim(),
      gender,
      birthDate,
      heightCm,
      weightKg,
      avatarUri,
      completed: true,
    });
    if (saved.avatarUri && saved.avatarUri !== avatarUri) deleteAvatar(saved.avatarUri);
    if (weightKg !== saved.weightKg) {
      // History only: the profile above is what counts, so this can't fail the save.
      await getRepos()
        .then((repos) => repos.weight.save({ calendar: today, weightKg }))
        .catch(() => undefined);
    }
    haptic.success();
    toast("Saved");
    leave();
    goBack(router);
  };

  return (
    <Screen title="Profile" back>
      <OfflineNote />
      <View style={{ alignItems: "center" }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Change your photo"
          onPress={() => toastOnFailure(pickPhoto(), "Could not open your photos")}
          style={{
            width: AVATAR,
            height: AVATAR,
            borderRadius: radius.pill,
            overflow: "hidden",
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors.surfaceRaised,
          }}
        >
          {avatarUri ? (
            <Image source={{ uri: avatarUri }} style={{ width: AVATAR, height: AVATAR }} />
          ) : (
            <Camera size={iconSize.xl} color={colors.textMuted} strokeWidth={ICON_STROKE} />
          )}
        </Pressable>
      </View>
      <TextField
        onBackground
        value={nickname}
        onChangeText={setNickname}
        maxLength={NICKNAME_MAX}
        placeholder="Your name"
        accessibilityLabel="Your name"
      />
      <SegmentedControl options={GENDERS} value={gender} onChange={(next) => setGender(next)} />
      <Section>
        <ListRow title="Date of birth" value={fullDate(birthDate)} onPress={birth.show} />
      </Section>
      <SectionTitle>Height</SectionTitle>
      <Card>
        <Stepper
          label="Height"
          value={height}
          min={heightLimits.min}
          max={heightLimits.max}
          format={(v) => `${v} ${heightLimits.unit}`}
          onChange={setHeight}
        />
      </Card>
      <SectionTitle>Weight</SectionTitle>
      <Card style={{ gap: space.md }}>
        <Stepper
          label="Weight"
          value={weight}
          min={weightLimits.min}
          max={weightLimits.max}
          step={0.5}
          format={(v) => `${v.toFixed(1)} ${weightLimits.unit}`}
          onChange={setWeight}
        />
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: space.sm }}>
          <Text variant="label" tone="muted">
            BMI
          </Text>
          <Text variant="heading" numeric>
            {bmiValue.toFixed(1)}
          </Text>
          <Text variant="label" tone="muted">
            {BMI_LABEL[bmiCategory(bmiValue)]}
          </Text>
        </View>
      </Card>
      {records && records.length > 1 && (
        <BarChart
          data={records.map((r) => ({
            label: shortDay(r.calendar),
            title: dayLabel(r.calendar),
            value: units === "imperial" ? weightInput(r.weightKg, units) : r.weightKg,
          }))}
          color={colors.accent}
          height={160}
          formatValue={(v) => v.toFixed(0)}
        />
      )}
      {records && records.length === 1 && (
        <Text variant="label" tone="muted">
          Last saved {weightText(records[0]!.weightKg, units)} on {dayLabel(records[0]!.calendar)}
        </Text>
      )}
      <Text variant="caption" tone="muted">
        Your watch uses this for calories and heart zones. It stays on this phone and your watch.
      </Text>
      <Button label="Save" onPress={() => void save()} />
      <DateSheet
        key={birthOpened}
        visible={birth.open}
        title="Date of birth"
        value={birthDate}
        min={bounds.min}
        max={bounds.max}
        onPick={setBirthDate}
        onClose={birth.hide}
      />
    </Screen>
  );
}
