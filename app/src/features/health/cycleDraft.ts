/** Whether the cycle form differs from what it opened with. Pure, so it is tested. */

import type { CycleDraft } from "./model/cycle";

export interface CycleForm extends CycleDraft {
  reminder: boolean;
}

export const cycleSavedText = (synced: boolean): string =>
  synced ? "Saved and synced to your watch" : "Saved. It syncs when your watch connects";

export const cycleFormChanged = (form: CycleForm, opened: CycleForm): boolean =>
  form.periodDays !== opened.periodDays ||
  form.cycleDays !== opened.cycleDays ||
  form.startCalendar !== opened.startCalendar ||
  form.reminder !== opened.reminder;
