import { Health } from "@/features/watch/screens/Health";
import { requireBound } from "@/features/devices/DeviceLink";

export default requireBound("watch", "Health monitoring", Health);
