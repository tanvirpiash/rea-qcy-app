import { Notifications } from "@/features/watch/screens/Notifications";
import { ErrorScreen } from "@/components";
import { requireBound } from "@/features/devices/DeviceLink";

export const ErrorBoundary = ErrorScreen;

export default requireBound("watch", "Notifications", Notifications);
