import { OtherApps } from "@/features/watch/screens/OtherApps";
import { ErrorScreen } from "@/components";
import { requireBound } from "@/features/devices/DeviceLink";

export const ErrorBoundary = ErrorScreen;

export default requireBound("watch", "Add an app", OtherApps);
