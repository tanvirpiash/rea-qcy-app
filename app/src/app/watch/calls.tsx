import { Calls } from "@/features/watch/screens/Calls";
import { ErrorScreen } from "@/components";
import { requireBound } from "@/features/devices/DeviceLink";

export const ErrorBoundary = ErrorScreen;

export default requireBound("watch", "Calls", Calls);
