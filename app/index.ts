import "expo-router/entry";

import { setBackgroundHandler } from "./modules/qcy-native";
import { restoreDeviceConnections } from "./src/background";

setBackgroundHandler(restoreDeviceConnections);
