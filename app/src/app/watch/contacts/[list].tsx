import { Contacts } from "@/features/watch/screens/Contacts";
import { ErrorScreen } from "@/components";
import { requireBound } from "@/features/devices/DeviceLink";

export const ErrorBoundary = ErrorScreen;

export default requireBound("watch", "Contacts", Contacts);
