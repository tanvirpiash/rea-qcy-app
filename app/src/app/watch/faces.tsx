import { Faces } from "@/features/watch/screens/Faces";
import { ErrorScreen } from "@/components";
import { requireBound } from "@/features/devices/DeviceLink";

export const ErrorBoundary = ErrorScreen;

export default requireBound("watch", "Watch faces", Faces);
