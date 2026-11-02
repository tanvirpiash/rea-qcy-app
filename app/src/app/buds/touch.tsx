import { ErrorScreen } from "@/components";
import { requireBound } from "@/features/devices/DeviceLink";
import { BudsTouchScreen } from "@/features/buds/screens/BudsTouchScreen";

export const ErrorBoundary = ErrorScreen;

export default requireBound("buds", "Touch controls", BudsTouchScreen);
