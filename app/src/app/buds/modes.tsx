import { ErrorScreen } from "@/components";
import { requireBound } from "@/features/devices/DeviceLink";
import { BudsModesScreen } from "@/features/buds/screens/BudsModesScreen";

export const ErrorBoundary = ErrorScreen;

export default requireBound("buds", "Modes", BudsModesScreen);
