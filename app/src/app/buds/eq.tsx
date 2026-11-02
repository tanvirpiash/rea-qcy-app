import { ErrorScreen } from "@/components";
import { requireBound } from "@/features/devices/DeviceLink";
import { BudsEqScreen } from "@/features/buds/screens/BudsEqScreen";

export const ErrorBoundary = ErrorScreen;

export default requireBound("buds", "Equaliser", BudsEqScreen);
