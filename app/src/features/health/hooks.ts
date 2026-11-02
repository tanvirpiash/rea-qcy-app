/** Small hooks shared by the health screens. */

import { useEffect, useState } from "react";
import { AppState } from "react-native";

import { type Calendar, toCalendar } from "@/health";

/** The current day, which rolls over at midnight and when the app returns. */
export function useToday(): Calendar {
  const [today, setToday] = useState(() => toCalendar(new Date()));
  useEffect(() => {
    const check = () => setToday(toCalendar(new Date()));
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") check();
    });
    const timer = setInterval(check, 60_000);
    return () => {
      subscription.remove();
      clearInterval(timer);
    };
  }, []);
  return today;
}
