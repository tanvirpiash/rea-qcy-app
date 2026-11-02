import { ErrorScreen } from "@/components";
import { requireBound } from "@/features/devices/DeviceLink";
import { BudsSoundScreen } from "@/features/buds/screens/BudsSoundScreen";

export const ErrorBoundary = ErrorScreen;

export default requireBound("buds", "Sound", BudsSoundScreen);
