import { Alarms } from "@/features/watch/screens/Alarms";
import { ErrorScreen } from "@/components";
import { requireBound } from "@/features/devices/DeviceLink";

export const ErrorBoundary = ErrorScreen;

export default requireBound("watch", "Alarms", Alarms);
