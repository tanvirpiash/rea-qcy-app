import { PickContacts } from "@/features/watch/screens/PickContacts";
import { ErrorScreen } from "@/components";
import { requireBound } from "@/features/devices/DeviceLink";

export const ErrorBoundary = ErrorScreen;

export default requireBound("watch", "Choose contacts", PickContacts);
