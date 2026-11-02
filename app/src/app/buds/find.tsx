import { ErrorScreen } from "@/components";
import { requireBound } from "@/features/devices/DeviceLink";
import { BudsFindScreen } from "@/features/buds/screens/BudsFindScreen";

export const ErrorBoundary = ErrorScreen;

export default requireBound("buds", "Find device", BudsFindScreen);
