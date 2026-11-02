/** Small hooks shared by the health screens. */

import { useEffect, useState } from "react";
import { AppState } from "react-native";

import { type Calendar, toCalendar } from "@/health";
import { useDeviceStore } from "@/store";

/** The current day: it rolls over at midnight, when the app returns and when the clock changes. */
export function useToday(): Calendar {
  const [today, setToday] = useState(() => toCalendar(new Date()));
  useEffect(() => {
    const check = () => setToday(toCalendar(new Date()));
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") check();
    });
    const unsubscribe = useDeviceStore.subscribe((state, previous) => {
      if (state.clockChanges !== previous.clockChanges) check();
    });
    const timer = setInterval(check, 60_000);
    return () => {
      subscription.remove();
      unsubscribe();
      clearInterval(timer);
    };
  }, []);
  return today;
}
