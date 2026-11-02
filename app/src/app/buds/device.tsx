import { ErrorScreen } from "@/components";
import { requireBound } from "@/features/devices/DeviceLink";
import { BudsDeviceScreen } from "@/features/buds/screens/BudsDeviceScreen";

export const ErrorBoundary = ErrorScreen;

export default requireBound("buds", "Device", BudsDeviceScreen);
