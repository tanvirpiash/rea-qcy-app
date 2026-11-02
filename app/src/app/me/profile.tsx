import { File, Paths } from "expo-file-system";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { useRouter } from "expo-router";
import { Camera } from "lucide-react-native";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";

import {
  BarChart,
  Button,
  Card,
  ErrorScreen,
  ListRow,
  Screen,
  SegmentedControl,
  Sheet,
  Text,
  toast,
  Section,
  SectionTitle,
  TextField,
} from "@/components";
import { getRepos } from "@/db";
import { useWeightRecords } from "@/db/hooks";
import { OfflineNote } from "@/features/devices/DeviceLink";
import { useToday } from "@/features/health/hooks";
import { dayLabel, shortDay, weightText } from "@/features/health/model/format";
import { Stepper, useOpen } from "@/features/health/ui";
import {
  BMI_LABEL,
  birthIsValid,
  heightBounds,
  heightFromInput,
  heightInput,
  NICKNAME_MAX,
  weightBounds,
  weightFromInput,
  weightInput,
} from "@/features/me/model/profile";
import { addDays, bmi, bmiCategory, type Calendar } from "@/health";
import { goBack } from "@/lib/goBack";
import { haptic } from "@/lib/haptics";
import { type Gender, useProfileStore, useSettingsStore } from "@/store";
import { ICON_STROKE, iconSize, radius, space, useTheme } from "@/theme";

export const ErrorBoundary = ErrorScreen;

const GENDERS = [
  { value: "female", label: "Female" },
  { value: "male", label: "Male" },
] as const;

const AVATAR = 96;
const WEIGHT_HISTORY_DAYS = 120;

function BirthSheet({
  visible,
  value,
  today,
  onSave,
  onClose,
}: {
  visible: boolean;
  value: Calendar;
  today: Calendar;
  onSave(calendar: Calendar): void;
  onClose(): void;
}) {
  const [year, setYear] = useState(Number(value.slice(0, 4)));
  const [month, setMonth] = useState(Number(value.slice(4, 6)));
  const [day, setDay] = useState(Number(value.slice(6, 8)));
  const pad = (n: number) => String(n).padStart(2, "0");
  const maxDay = new Date(year, month, 0).getDate();
  const shownDay = Math.min(day, maxDay);
  const calendar = `${year}${pad(month)}${pad(shownDay)}`;
  const valid = birthIsValid(calendar, today);
  return (
    <Sheet visible={visible} onClose={onClose} title="Date of birth">
      <View style={{ gap: space.md }}>
        <Stepper
          label="Year"
          value={year}
          min={Number(today.slice(0, 4)) - 120}
          max={Number(today.slice(0, 4))}
          onChange={setYear}
        />
        <Stepper label="Month" value={month} min={1} max={12} onChange={setMonth} />
        <Stepper label="Day" value={shownDay} min={1} max={maxDay} onChange={setDay} />
        <Button
          label="Done"
          disabled={!valid}
          onPress={() => {
            onSave(calendar);
            onClose();
          }}
        />
      </View>
    </Sheet>
  );
}

export default function Profile() {
  const router = useRouter();
  const { colors } = useTheme();
  const today = useToday();
  const profile = useProfileStore();
  const units = useSettingsStore((s) => s.units);
  const [nickname, setNickname] = useState(profile.nickname);
  const [gender, setGender] = useState<Gender>(profile.gender);
  const [birthDate, setBirthDate] = useState(profile.birthDate);
  const [height, setHeight] = useState(() => heightInput(profile.heightCm, units));
  const [weight, setWeight] = useState(() => weightInput(profile.weightKg, units));
  const [avatarUri, setAvatarUri] = useState(profile.avatarUri);
  const birth = useOpen();
  /** Save goes back afterwards, so a double tap would leave this screen twice. */
  const saving = useRef(false);
  const records = useWeightRecords(addDays(today, -WEIGHT_HISTORY_DAYS), today);
  const heightLimits = heightBounds(units);
  const weightLimits = weightBounds(units);
  const heightCm = heightFromInput(height, units);
  const weightKg = weightFromInput(weight, units);
  const bmiValue = bmi(heightCm, weightKg);

  const pickPhoto = async () => {
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: "images",
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.8,
    });
    const asset = picked.assets?.[0];
    if (picked.canceled || !asset) return;
    try {
      // The picker's copy lives in the cache, which Android may clear.
      const target = new File(Paths.document, `avatar-${Date.now()}.jpg`);
      new File(asset.uri).copy(target);
      setAvatarUri(target.uri);
    } catch {
      toast("Could not use that photo");
    }
  };

  const save = async () => {
    if (saving.current) return;
    saving.current = true;
    profile.update({
      nickname: nickname.trim(),
      gender,
      birthDate,
      heightCm,
      weightKg,
      avatarUri,
      completed: true,
    });
    if (weightKg !== profile.weightKg) {
      // History only: the profile above is what counts, so this can't fail the save.
      await getRepos()
        .then((repos) =>
          repos.weight.save({
            calendar: today,
            weightKg,
            bmi: Math.round(bmiValue * 10) / 10,
          }),
        )
        .catch(() => undefined);
    }
    haptic.success();
    toast("Saved");
    goBack(router);
  };

  return (
    <Screen title="Profile" back>
      <OfflineNote />
      <View style={{ alignItems: "center" }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Change your photo"
          onPress={() => void pickPhoto()}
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
        <ListRow title="Date of birth" value={dayLabel(birthDate)} onPress={birth.show} />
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
      {birth.open && (
        <BirthSheet
          visible
          value={birthDate}
          today={today}
          onSave={setBirthDate}
          onClose={birth.hide}
        />
      )}
    </Screen>
  );
}
