import { ErrorScreen } from "@/components";
import { requireBound } from "@/features/devices/DeviceLink";
import { BudsPowerScreen } from "@/features/buds/screens/BudsPowerScreen";

export const ErrorBoundary = ErrorScreen;

export default requireBound("buds", "Power", BudsPowerScreen);
