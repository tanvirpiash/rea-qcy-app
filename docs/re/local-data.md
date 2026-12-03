# Local data and health logic (QCY app 4.0.7, S7 watch 47860)

Static analysis only. Paths are under `com/qcymall/earphonesetup/` unless they start with `com/`. "UTE" means `v3ui/mamager/watchmodel/UTEWatchManager.java`, "tool" means `v3ui/mamager/watchmodel/ute2/UTE2DataTool.java`, "manager" means `v3ui/mamager/QCYWatchManager.java`.

## 1. The most important finding: much of the health logic is on the cloud

The original app does not compute most history on the phone.

| Screen data | `getWatchData` type | Today | Other days/ranges |
|---|---|---|---|
| Heart rate | 2 | Local DB, `requestTodayRateDate` | Server |
| SpO2 | 3 | Local, `requestTodayOxygenDate` | Server |
| Sleep | 4 | Server | Server |
| Steps | 5 | Server | Server |
| Stress/mood | 7 | Local, `requestTodayMoodPress` | Server |
| Breath | 11 | Local (not S7) | Server |

`manager.getWatchData` uses local only when start == end, range contains today and type is 2, 3, 7, 11. Everything else goes through `WatchHttpAPI.getWatchData` (`modelId, deviceName, mac, type, firmwareVersion, time="start-end"`), returning `WatchDataBean{count, mongoUserWatchLogs[], status}`.

So these are server-computed and the formula is NOT in the APK:
- Multi-day aggregates: `avg`, `max`, `min`, `pressure*`, HR/stress status percentages over ranges, `totalStep`, `totalDistance`, `totalCalories`.
- All sleep aggregates: `sleepTotalTimeAvg`, `deepTimeAvg/Prop`, `lightTimeAvg/Prop`, `remAvg/remTimeProp`, `awakeAvg/awakeTimeProp`, `beginTimeAvg`, `endTimeAvg`.
- Sleep status flags `*Status` (0 low, 1 normal, 2 high) and `starlevel`/`starlevelmessage`.
- Dashboard `WatchHomeData` trends (`userWatch/getWatchHomePageUserLog`).
- `AllSportDataBean` totals (`runWatch/findSportsModesInfos`).

Rebuild decision: the local copies exist in full (section 2), so implement these locally. Section 7 gives a derived proposal, labelled as such.

**Not found in the APK:** resting HR calculation, a numeric sleep score formula, PAI. No resting-HR, PAI or vitality field exists in `WatchDataBean`. `rest_state` is just the HR band < 97, not resting HR.

## 2. LitePal database

`assets/litepal.xml`: db `Earphone`, version 119.

Tables relevant to the two devices:

| Model | Purpose | Key fields |
|---|---|---|
| `model.Devicebind`, `model.QCYEarphoneBean` | Earbud binding | Fork C |
| `model.controlpanel.EarphoneKey`, `SysEQSeted`, `model.EQIndexBean`, `model.EarphoneColorBean`, `model.KeyValueBean` | Earbud settings | Fork C |
| `v3ui.bean.QCYWatchBean` | Watch and all its settings | See below |
| `LocationBean` | Location | |
| `WatchCard` | Legacy local card list | `ID,index,name,unit,used,value` |
| `SyncStartTime` | Per-MAC sync cursors | `mac` + `<type>Watch` and `<type>Service` strings for rate, rateTest, step, sleep, oxygen, sport, bloodPressure, breathRate, moodPressure. `yyyyMMddHHmm` |
| `LocalSetBean` | Phone features | `isCallNotify,isRejectCall,isSMSNotifiy` |
| `NotificationAppBean` | Per-app notification toggles | Fork B |
| `SportGoal` | Workout goal | `ID=1,type,distance(m),duration(s),calories` |
| `CustomDialBean` | Custom dials | Fork B |
| `QuickReplyBean` | SMS replies | Fork B |
| `MoodPressBean` | Stress | `calendar,time(min),moodValue,pressureValue,fatigueValue,*Des,testResultStatus,uploadStatus` |
| `StepDataBean` | Daily steps | `calendar,steps,calories(kcal),distance(km),walk*/run*`, one-to-many below |
| `StepHourDataBean` | Hourly | `time(min, end of hour),step,totalCalories,totalDistances(km)` |
| `StepWalkHourDataBean`, `StepRunHourDataBean` | Hourly walk/run | `start/endWalkTime,walkSteps,...` |
| `RateDayDataBean` | HR samples | `calendar,time(min),rate,uploadStatus` |
| `SleepDataBean` | Nightly sleep | `calendar,beginTime,endTime(min of day),sleepTotalTime,deepTime,lightTime,remTime,awakeTime(min),awakeCount,isSupportRem,sleepInfos,snoozes` |
| `SleepInfoBean` | Stage segment | `startTime,endTime(min),colorIndex,timeStamp,useTime(s)` |
| `SleepSnoozeDataBean` | Nap | Same as sleep summary |
| `OxygenDataBean` | SpO2 | `calendar,time,oxygenValue,startDate,uploadStatus` |
| `SportDataBean` | Workout | See section 6 |
| `BloodPressureDataBean`, `BreatheBean` | Unused on S7 | |
| `MenstrualCycleBean` | Cycle record | Fields present, but S7 flow stores values on `QCYWatchBean` |
| `easource.EAStepDailySourceData` | Raw step minutes | **Used by S7**: `dayString,steps,distance(cm),calorie(cal),time_stamp,duration` |
| `easource.EARateSourceData` | Raw HR | Used by S7: `calendar,time,hr_value` |
| `EASleepSourceData`, `EAOxygenSourceData`, `EAPressureSourceData` | Raw | Sleep source is in-memory on S7 |

`calendar` is always `yyyyMMdd`. `time` in minutes since local midnight.

`QCYWatchBean` persisted fields: identity (`mac, modelId, deviceName, productName, icon, firmwareVersion, vendorId, flageid, bluetoothVer`); goals (`stepTask` default 8000, `calTask` default 300, `distanceTarget` default 1.0 km, `sportDurationTask`, `*TaskSwitch`); display (`deviceUnit` 1 metric / 2 imperial, `deviceHourType`, `deviceLanguage`, `celsiusFahrenheitValue` 0 C / 1 F); health monitor (`autoRateCheck`, `alertHeartRateOn`, `maxHeart`, `minHeart`, `oxygenOpen/Interval/Start/EndMinute`, `moodPressureOpen/...`, `respiration*`, `sportRemindHeart` default 166, `sportRemindHeartSwitch`); sedentary (`sedentaryOpen, sedentaryDurationl, sedentaryStart/EndMinute`); DND (`disturbOpen, disturbFirmwareOpen, disturbStart/EndMinute`); others (`handBrightScreenSwitchOpen, offScreenTime, watchFindPhoneOpen, bandLostOpen, vibrate, incallCommand, sosPhone, sosSwitch, password, passwordSwitch, screenShape, contactsMaxNum`); standby (`standbyEnable, timeEnable, allEnable, standbyStartMinute` default from `DfuAdapter.STATE_READ_PROTOCOL_TYPE` (value not resolved), `standbyEndMinute` 1380); menstrual (`menstrualPeriodLg, physiologicalLg, beforeMenstrualTime, menstrualRemine`). Latest-value cache fields (`steps, calories, distances, rate, rateTime, oxygenValue, sleepTotalTime, battery...`) are refreshed from tables.

## 3. SPManager keys relevant to the watch

File `com/qcymall/utils/SPManager.java`, prefs name `earphone_sp`.

| Constant | Key | Use |
|---|---|---|
| `SPKEY_REFRESH_TIME` | `RefreshTime` | Last sync time on the status card |
| `SP_REFRESH_TIME` | `refresh_time` | Last home data refresh |
| `SPKEY_WATCHSETTING_SECOND` | `watch_second_setting` | Background guide shown once |
| `SP_BACKGROUND_GUID_SETTED` | `background_guid_setted` | Background guide done |
| `SPKEY_VOICE_BROADCAST` | `voice_broadcast` | Sport voice |
| `SP_TODAY_GOAL_STEPS/CALORIES/DISTANCE` | `today_goal_*` | Congratulation shown |
| `SPKEY_FINDPHONE_SWITCH` | `findPhoneSwitch` | Find phone |
| `SPKEY_MAP_TYPE` | `mapType` | Map provider |
| `SPKEY_ELPOUPDATE_TIME` | `elpoUpdateTime` | GPS ephemeris |
| `SPKEY_CALL_TIMEOUT`, `_ENABLE` | `call_timeout*` | Call handling |
| `SPKEY_USERINFO`, `_GUEST`, `SPKEY_USERID`, `SPKEY_LOGINTOKEN` | | Account |
| `SPKEY_BLEDEVICEINFO_S3`, `SPKEY_BLEDEVICE_LANGUAGES_S3` | | Device info cache |
| `LANGUAGE` | `UserSettingLanuage` | App language |
| `SPKEY_LASTUSEDEVICE` | `lastUseDevice` | Last device |
| `SPKEY_GLOBAL_THEME`, `SPKEY_SINGLE_THEME`, `SPKEY_CURSELECTEQ`, `SPKEY_LAST_SAVEEQ_INDEX`, `SPKEY_FIRSTEQSETTING` | | Earbuds (fork C) |

Other files: `getFilesDir()/json/watch_card_<modelId>.json` caches the home card response. Serial `MenstrualUtil.forecastData` is memory only.

## 4. Data import on S7

All in tool.

### Steps (`checkStepData`)

Raw `FitnessStepData{calendar,step,distance,calories,startTime}` saved to `EAStepDailySourceData`:
- `distance_cm = distance * 100` (source metres)
- `calorie = (int)(calories * 1000)` (source kcal)

Daily rollup across raw rows for that day:

```
steps    = Σ steps
calories = Σ calorie / 1000          kcal
distance = Σ distance_cm / 100000    km
duration = Σ duration
walkSteps = runSteps = steps         (S7 does not split walk/run)
```

Hour bucket:

```
hourMin = ((ts - startOfDay) / 3600) * 60 + 60   integer division
```

So `time=60` is 00:00–00:59. Same value becomes `StepWalkHourDataBean.endWalkTime`, `startWalkTime = time - 60`.

Daily step/calorie/distance are watch-computed. The app only sums.

### Heart rate (`checkRateData`)

Saved if `0 < rate < 254` and not duplicate. Latest becomes the dashboard value.

### SpO2 (`checkOxygenData`)

`OxygenDataBean.getOxygenDateBean(FitnessOxygenData)`, de-duplicated. Event 3002 and 1014.

### Stress (`checkPressureData`)

`StressData` → `MoodPressBean(calendar,time,moodValue=0,pressureValue,...)`. Mood is unused. Latest sets `mMoodPressureRealTime`.

### Sleep (`handleMessage(3)` and `checkSleepData`)

`syncSleepHistoryData(since-3600, now)` with SDK `SleepData{startTime,sleepType}`:

| UTE `sleepType` | Meaning | `EABleSleepData.SleepMode` | QCY `colorIndex` |
|---|---|---|---|
| 1 | Deep | deep (5) | 0 |
| 2 | Light | light (4) | 1 |
| 3 | Wake | wake (2) | 2 |
| 4 | REM | rem (3) | 3 |
| 7 | Enter | enter | |
| 8 | Quit | quit | |

(`esSleepMode2QCYMode`: 2→2, 3→3, 4→1, 5→0.) Mode numbers for enter/quit: not in the scanned source.

Walk the list from newest to oldest:

```
on quit:    new SleepDataBean(calendar=day of quit, endTime=minOfDay(quit)), remember tEnd
on stage s (not the very last row, session open):
    segment start = s.time, end = next row's time
    seconds = end - start
    awake: awakeCount++, awakeTime+=seconds
    rem/light/deep: add seconds to that bucket
    insert segment at front
on enter:
    beginTime = minOfDay(enter)
    sleepTotalTime = ((tEnd - tEnter) - awakeSeconds) / 60          minutes
    deep/light/rem/awake = seconds / 60
    if sleepTotalTime < 180: save as a nap (snoozes[], sleepInfos=null)
    else save normal session
```

Note: `calendar` is the wake-up day. `sleepTotalTime` excludes awake. A session shorter than 3 hours never shows as main sleep. `supportRem` is always false here.

Sessions under 180 are also displayed as "--" on the home card and `HealthV2VM` (`> 180`).

## 5. Today's aggregates (exact, on-phone)

`manager.requestTodayRateDate`:

```
max, min, avg = max/min/floor(sum/n) of today's RateDayDataBean
Bands by rate r:  r<=95, <=114, <=133, <=152, <=171, else
p_i = (count_i * 10000) / n   integer
rem = 10000 - Σ p_i
add rem to the band of the LAST sample
percent = p_i / 100
```

The band edges here (95/114/133/152/171) differ from the labels in the UI (97/117/136/156/175). That is a mismatch in the original; the state text uses the second set (`DailyFragment.setState`). Note gaps there: 97–98 etc return "".

`manager.requestTodayMoodPress`, pressure value v:

```
Σ, max, min, avg = floor(sum/n)
Bands:  v<30 easy, v<60 normal, v<80 medium, else high
Same 10000-basis-with-remainder-on-last-sample percentages
Mood bands exist (0 negative, 1 calm, 2 positive) but S7 sets mood=0
```

`manager.requestTodayOxygenDate`: `avg=floor(sum/n)`, min, max.

Home "today": `steps = steps + sportsSteps` (`TodaySEventView.updateData`). On S7 sportsSteps/Calories/Distance are always 0 (UTE returns 0), so workouts are assumed included in the watch's totals. Calories shown as `round(c*10)/10` with integer division, which is `round(c*10)/10` truncated to int. Distance `decimalFormatLastTwo`.

`SummaryBeanUtils.setStepBeanList`: calories `round(totalCalories*10)/10` (integer division).

Latest-value freshness: sleep shown if newer than 6 days and > 180 (`HealthV2VM`).

Goal progress:
- Daily rings: `WatchStepSemCircleView`/`WatchStepCircleView` use current/max per metric. The exact clamp is in those views (progress angle; not transcribed).
- `checkTodayGoal`: reached = value ≥ target, with a one-time SP flag, reset as soon as the value is below target. Order: steps, kcal, distance; only one dialog per call.
- Workout goal percent (`SportManager.updateGoalPercentage`):

```
distance: (int)(km*100 / (goalM/1000))
duration: (seconds*100) / goalSeconds
calories: (kcal*100) / goalKcal
```

`getSportGoalType(showDistance)`: if goal is distance and the sport has no distance, fall back to calories.

## 6. Sport

Workout type numbers: `UTE2WorkoutType` constants.

`UTE2DataTool.getSportDateBean(WorkoutData)` (history) maps:

```
bleAveragePace=pace, bleAverageRate=heart, bleMaxRate, bleMinRate
bleSportsCalories=(int)calories
bleSportsDistance=round2(distanceMetres/1000)
bleStepCount=step, bleSportsCount=count
time=duration, or end-start
bleAllRate=hex concat of RecordDetailData.heartRate>0
bleAllPace=pace>0 list
```

Bug note: start/end are parsed to milliseconds. If `duration` is 0 the fallback `time = end - start` is therefore in ms, not seconds. Use seconds in the rebuild.

`getSportDateBean(RecordSummaryReport)` is the post-workout version with `avgPace`, `calorie`, `step`, `distance/1000`, `workoutType`, `duration`; calendar is today. Averages `bleRateReal` of app samples.

`bleAllRate` encoding: `Integer.toHexString` per sample, then parsed with a 2-char split (`SportUtil.getBleAllRateList`). Rates ≥ 256 impossible, but rates below 16 would produce one char and shift the parse. Use a JSON array in the rebuild.

Units and formulas:

| Value | Formula | Source |
|---|---|---|
| Pace seconds per km | Stored in `bleAveragePace` from the watch | |
| Speed from pace | `3600 / pace` km/h | `WatchUitls.convertPaceToSpeed` |
| Pace text | `mm'ss"`, min clamp 99, 0 → `--'--"` | `getSportPaceFormat(int)` |
| Pace with duration/distance | `seconds / km`; km ≤ 0.01 → `--'--"` | `getSportPaceFormat(j,d,bean)` |
| Pace for watch sync | `(s/60)/km`, 0 if km ≤ 0.01 | `getSportsModesControlInfoPace` |
| `paceFromSpeedS7(v)` | `(int)(1000/(v/10))`, clamp 3600 | Input speed unit 0.1 m/s |
| Imperial | `km * 0.621371192237` (S7 branch) | `SportExtKt.metricToImperial` |
| Metric from imperial | `mi / 0.621371192237` | `imperialToMetric` |
| Imperial pace | `pace / metricToImperial(1.0)`, truncated to int | `getImperialSpeedValue` |
| Rounded imperial | `round(x*10^n)/10^n` | `getImperialValue` |
| Fahrenheit | `(int)(c*1.8+32)` | `getTempValue` |
| GPS distance | Chord length: `asin(|v1-v2|/2) * 12742001.5798544` m | `SportExtKt.calculateLineDistance` |

Not-enough-data rule (`SportUtil.getNoSaveDataFlag`, UTE_ACTIONS): if the sport shows distance: `seconds<60 || km<0.2`; else `seconds<60 || kcal<=1`.

App-side step formulas (used only for sport modes 1 and 9 sync, `PedometerUtils` in `com/yc/pedometer/utils`). Height cm, weight kg from SDK prefs:

Distance km with `isSupportFunction_Second(4096)`:

```
run  (mode 1): steps * (male ? .5461055 : .5047813) * height / 100000
walk (other):  steps * (male ? .410267  : .4151582) * height / 100000
```

Otherwise `steps * stepLengthCm / 100000`.

Calories kcal with that function flag:

```
run:  male:   weight*.9288487 * (height*.5461055) * steps / 100000
      female: weight*1.23493  * (height*.5047813) * steps / 100000
modes 2,3,4: 0
walk: if isSupportFunction_8(32768): ((steps*5.2*height/800)*weight)/1800
      male:   weight*.5907296 * (height*.410267) * steps / 100000
      female: weight*.7918928 * (height*.4151582) * steps / 100000
```

Otherwise `weight*0.708*stepLength*steps/100000`. Which flags are set for S7 is a device runtime value: unknown here.

`calculateCaloriesForDistance`: uses factors 1.036 (mode 1), 1.05 (mode 2); not on the S7 flow.

HR zones in workouts (`SportExtKt.getHeartRateAnalysisHuawei`, S7 uses this since `isHuaweiHeartRateStatus` is true):

```
maxHr = 220 - age
ignored: r <= .5*maxHr
warm-up:   .5 < r <= .6
fat burn:  .6 < r <= .7
aerobic:   .7 < r <= .79
anaerobic: .79 < r <= .89
maximum:   .89 < r <= maxHr
Above maxHr: counted in the total but in no zone
percent = zone/total*100, normalised by largest-remainder to 100 (SportUtil.getPercentList)
```

Display order in `updateHeartRateHuawei` reads list index 4,3,2,1,0, with titles Maximum..Warm-up. Warning HR: `setHeartSportWarn`: default 166, `220-age` is sent as the second value.

Sample rate: one app sample per ≥ 10 s while HR non-zero (`Exercise2VM.addSportsModesInfo`).

## 7. Proposed local formulas for server-only values (derived, not from the app)

Mark these as rebuild choices. They are consistent with strings and field names but are not the vendor's.

| Field | Proposal |
|---|---|
| `avg, min, max` week/month | From daily series |
| Sleep averages | Mean over days with main sleep |
| `deepTimeProp` etc | `deep/(deep+light+rem+awake)*100`. The denominator is a guess; `sleepTotalTime` might be used instead |
| Status flags | Compare to strings: duration 6–10 h, deep 20–60%, light < 55%, awake < 10%, REM 10–30%, sleep time before 24:00, wake after 06:00 |
| `starlevel` | Unknown; omit or define own |
| `beginTimeAvg`, `endTimeAvg` | Circular mean for times around midnight |

## 8. Menstrual cycle

Stored values: `beforeMenstrualTime` (last period start `yyyyMMdd`), `menstrualPeriodLg` (D, duration), `physiologicalLg` (C, cycle), `menstrualRemine`.

`com/yc/pedometer/sdk/FemaleMenstrualCycleUtils.getFemaleMenstrualCycle(start, D, C)`, identical to `ute2/FemaleMenstrualCycleUtils2`:

```
menstrual days: start + [0, D)
next = start + C
ovulationDay = next - 14
fertileStart = ovulationDay - 5
fertile days:  fertileStart + [0, 10)
for i in [0, C):
    day = start + i
    type = 0 if menstrual, 1 if fertile, 2 otherwise
```

Menstrual wins over fertile. Types: 0 menstrual, 1 ovulation/fertile, 2 safe.

Calendar (`MenstrualVM.initCalendarViewData`): current cycle with forecast=false, then 13 more cycles (`start += C`) with forecast=true. Type 2 not drawn. Colours (`MenstrualUtil.getSchemeCalendar`): 0 actual #fe8fb2 scheme "0"; 0 forecast #fdd9d1 scheme "3"; 1 #a0e9dc scheme "1".

Dashboard (`MenstrualUtil.get5Forecast`): build 8 cycles (`getMenstrualYearForecast`), keep days from today to today+5 inclusive. Requires non-empty start and D, C non-zero. Today's text is the first item: 0 physiological_period, or physiological_forecast if `day >= start + C` (`isPhyForecast`); 1 physiological_ovulation; 2 physiological_security_period.

No learning from history: prediction only uses the last start and two fixed lengths. It does not advance `start` automatically, so an old date simply projects 8 or 14 cycles ahead.

Sync to S7 (`UTEWatchManager.setPhysiologicalPeriod`):

```
MenstrualCycleData(historyCycleSize=1, futureCycleSize=1,
  modifyTime=seconds(start), manualMenstrualDays=D, manualCycleDays=C)
MenstrualData(startTime=seconds(start), endTime=start+(D-1)*86400,
  easyToPregnantStart=seconds(first type-1 day, or start if none),
  easyToPregnantEnd=that + count*86400, cycleDays=C, isManual=true)
setMenstrualNotifyAbility([MenstrualNotify(1,on), MenstrualNotify(2,on)])
```

`getSeconds(s)` = local midnight of `yyyyMMdd` in epoch seconds. Server: `updateWatchInfo` with those fields; read back via `WatchAPI.getMenstrualService().getUserWactchDevices()`. Dialog ranges: period 3..8 days, cycle 24..40 days.

## 9. BMI

`HealthV2VM.initHealthData`, `WeightCardActivity.updateBMI`:

```
heightM = stature * (statureUnit==2 ? 0.0254 : 0.01)
kg = weight * (weightUnit==2 ? 0.4535924 : 1)
bmi = kg / heightM^2
<17 under_weight #2676ed
17..25 normal #4dbc17
25..30 overweight #ffaa31
>30 obesity #ee5d31
```

`statureUnit==2` is treated as inches. Weight wheel range 20–200, decimal 0.0–0.9.

## 10. Upload and sync cursors

`SyncStartTime` keeps two cursors per data type. `*Watch` is last read from the watch; `*Service` is last uploaded. `WatchDataUploader` builds `WatchDataCollection` rows from local tables after `*Service` and posts through `WatchHttpAPI.uploadWatchDataNew` / `uploadSportData`. Rate, oxygen and mood uploads are throttled to 600000 ms from the home screen. `deleteWatchLocalDBData` (factory reset or unbind path) clears tables and calls `deleteWatchUserLog`.

For a local-only rebuild, keep the `*Watch` cursor and skip uploading.

`readDataListStepHeartOxygen` is throttled to once per 30 s.

## 11. Weather

Local cache in memory only (`WeatherManager.lastWeatherBean`, UI 30 min). Watch push: `getUTE2WeatherCode(iconString)` maps QWeather icon to UTE code: 100,150→0; 101–103,151–153→1; 104→2; 300,301,350,351→3; 302,303→4; 304→5; 305→7; 306→8; 307→9; 310→10; 311→11; 312→12; 457→13; 400→14; 401→15; 402→16; 403→17; 501→18; 313→19; 507,508→20; 314→21; 315→22; 316→23; 317→24; 318→25; 408→26; 409→27; 410→28; 504→29; 503→30; 502→53; others 99 (default on parse failure uses 101).

`setTodayWeather` defaults when absent: pm25 5, aqi 200, humidity 50. `setFutureWeather`: 24 hourly slots all set to the current temperature and icon, plus days 1..6.

## Unknowns

- Server-side formulas in section 1.
- `isSupportFunction_Second(4096)`, `isSupportFunction_8(32768)` values on S7.
- `DfuAdapter.STATE_READ_PROTOCOL_TYPE` numeric value for the standby default.
- `UserManager.getAge` fallback for HR zones when no user is set.
- Clamping details in ring views.

STATUS: COMPLETE
