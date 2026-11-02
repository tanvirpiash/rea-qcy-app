import { PickContacts } from "@/features/watch/screens/PickContacts";
import { requireBound } from "@/features/devices/DeviceLink";

export default requireBound("watch", "Choose contacts", PickContacts);
