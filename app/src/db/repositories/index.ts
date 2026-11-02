import type { Db } from "../types";
import { DevicesRepository } from "./devices";
import { HealthRepository } from "./health";
import {
  CustomDialsRepository,
  MenstrualRepository,
  SettingsRepository,
  WeightRepository,
} from "./personal";
import {
  AlarmsRepository,
  ContactsRepository,
  NotificationAppsRepository,
  QuickRepliesRepository,
} from "./phone";

export * from "./devices";
export * from "./health";
export * from "./personal";
export * from "./phone";

export interface Repositories {
  devices: DevicesRepository;
  health: HealthRepository;
  alarms: AlarmsRepository;
  contacts: ContactsRepository;
  notificationApps: NotificationAppsRepository;
  quickReplies: QuickRepliesRepository;
  settings: SettingsRepository;
  menstrual: MenstrualRepository;
  weight: WeightRepository;
  customDials: CustomDialsRepository;
}

export const createRepositories = (db: Db): Repositories => ({
  devices: new DevicesRepository(db),
  health: new HealthRepository(db),
  alarms: new AlarmsRepository(db),
  contacts: new ContactsRepository(db),
  notificationApps: new NotificationAppsRepository(db),
  quickReplies: new QuickRepliesRepository(db),
  settings: new SettingsRepository(db),
  menstrual: new MenstrualRepository(db),
  weight: new WeightRepository(db),
  customDials: new CustomDialsRepository(db),
});
