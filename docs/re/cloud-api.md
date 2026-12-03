# QCY cloud API (static analysis of v4.0.7 build 717)

Derived from decompiled code only. No request was sent, so nothing here proves server behaviour. Paths are relative to `src/sources/com/qcymall/`. Third-party keys and embedded passwords are not reproduced; section 8 says where they live.

Scope: flows needed by watch model 47860 (S7, `QCY Active GT`) and earbuds 32882 / 0x8072 (`QCY Buds ANC`). Endpoints only used by excluded features are listed in section 9.

## 1. Hosts

| Name | Base URL | Used by | Declared in |
|---|---|---|---|
| Earphone/user host | `https://appcontent.qcy.com/` | `HTTPApi` (OkHttp), `EarPhoneAPI` (Retrofit) | `earphonesetup/utils/HTTPApi.java:62` |
| Watch host | `https://api.watch.qcy.com/` | `WatchHttpAPI` (OkHttp), `WatchAPI` + `MainRetrofitUtils` (Retrofit), `FileDownloader` | `v3ui/mamager/WatchHttpAPI.java:82`, `network/NetworkModeConstant.java:5`, `http/FileDownloader.java:27` |
| Static help pages | `https://mapp.qcymall.com/qcyearphones/zh/` | App help web page (`help/appQuestion?manufacturer=<lowercase>&syssdk=<int>`) | `HTTPApi.java:53`, `SettingUtils.openAPPHelpSetting` |

**Region switching: none in this build.** `userUrl` is a mutable static, but nothing assigns it other than its initialiser, and `isTestServer` is false in both clients. Region is expressed only through the `country` and `lang` headers. The two hosts are not interchangeable: user, earbud and EQ calls go to appcontent, while watch, product list, control panel and weather go to api.watch. Mind the host column below, because for example `user/getUserInfo` is called through `HTTPApi` even though it is declared in `WatchHttpAPI`.

The app sets `usesCleartextTraffic="true"`. `MainRetrofitUtils`'s client uses `HttpSSLUtils.createInsecureHostnameVerifier()` (`OkHttp3Utils.java:121`), so hostname checks are disabled on that client. There is no certificate pinning in `HTTPApi`, `WatchHttpAPI`, `WatchAPI` or `EarPhoneAPI`.

## 2. Auth, headers, signing

**There is no request signing.** No timestamp, nonce or signature header exists in any of the four clients. Authentication is a bearer token only.

Headers on every first-party call (`HTTPApi.postUser`, `WatchAPI.lambda$static$0`, `OkHttp3Utils.mTokenInterceptor`):

| Header | Value |
|---|---|
| `lang` | `LanguageUtil.getHttpHeaderLanguage()`: the device language; `zh_tw` for zh in TW/HK/MO; `he` for `iw` |
| `country` | `Locale.getDefault().getCountry()` |
| `sys_` | `android` |
| `app_version` | `4.0.7_717` (literal; `Constants.EXTRA_KEY_APP_VERSION` resolves to `app_version`) |
| `Authorization` | `Bearer <token>`, only if a token is saved |
| `Content-Type` | `application/json; charset=utf-8` on JSON bodies; form and multipart otherwise |
| `User-Agent` | `Android-XT-Water-Phone` on Retrofit clients only |

GET helpers `getTest` also append `?lang=<lang>` (or `&lang=`) to the URL. `getUsual`, `getRequest` and `getNoTokenTest` do not.

Token lifecycle:

- Saved in SharedPreferences under `SPManager.SPKEY_LOGINTOKEN`, mirrored in `UserManager.savedToken`. `isLogin()` is simply "token is non-empty".
- `MainRetrofitUtils.init()` bakes `"Bearer " + token` into the client at init, and is re-run after login. When logged out it sends the literal `Bearer ` (with a trailing space), because the check at `OkHttp3Utils.java:44` uses `||`.
- There is no refresh token or expiry handling. A response body with `code == 401` posts `EventBusMessage(401)`. `V2MainActivity` then clears token and user info, clears device lists, and goes to `LoginActivity` with the `login_invalid_code` toast. `postFile` and `postUserForm` do not treat 401 specially.

Credential encryption (`http/EncryptUtils.java`): `user/login` and `doRegister` encrypt account and password, and the `forgetPass`/`reiniciar` calls encrypt only the password, each with RSA/ECB/PKCS1Padding using a public key hardcoded in that class, Base64 NO_WRAP output. `encrypt()` returns plaintext if `"4.0.0".compareTo(appVersionName) >= 0`, a string comparison, so version-gated server behaviour may exist. An RN client would need this public key and an app version above that threshold in `app_version`.

Client details:

- `RepeatInterceptor` on `HTTPApi` cancels a duplicate in-flight identical URL with `IOException("cancel")`, which callbacks ignore.
- `getAdvertise` uses a separate 5 s client. Other timeouts: 60 s (`WatchHttpAPI`, `EarPhoneAPI`, `MainRetrofitUtils`), 30 s (`WatchAPI`).

## 3. Response envelopes

| Class | Shape | Success |
|---|---|---|
| Raw JSON (`HTTPApi`, `WatchHttpAPI`) | `{code:int, msg:string, data:any}`, some with `rows`, `total` | `code == 200` |
| `http/ApiResult<T>` | `{code:int, msg:string, data:T}` | handled by `http/CommonObserver` |
| `http/ApiPageResult<T>` | `{code:int, msg:string, rows:T, total:int}` | as above |
| `network/bean/HttpResult<T>` | `{code, ...results}`, mapped by `HttpRetrofitUtils.HttpResultFuncOne` against `NetworkConstant.SUCCEED_CODE` | |

The JSON key `code` comes via `a.j`, which is `com.heytap.mcssdk.a.a.j = "code"`. `test123.java` shows that a real response also carries `success:boolean` and `time:string`.

`MainRetrofitUtils` runs through an RxCache layer. Chart data can be served from cache depending on the `z` flag of `getWatchLog`.

## 4. Is login mandatory?

**In the original app: a session is mandatory at the UI level, but an account is not.**

- `FirstStartActivityV2.onGoMainActivity()` opens `V2MainActivity` only if `isLogin()`; otherwise `LoginActivity`. `LoginActivity` has no skip or back-to-home path.
- `LoginActivity.guestMode()` (button `guest_tv`, string `login_as_guest` = "Tourist Mode") calls `GET user/touristMode` with no token and no credentials. It treats the response as a login, so `data.token` and `data.user` are saved, and `user.type == 1` means guest (`UserManager.isGuest()`). The returned user is stored under `SPKEY_USERINFO_GUEST`, and the next tourist login passes `?userId=` to reuse that identity.
- The Tourist button is visible only when the device language does not contain `zh` (`LoginActivity.java:138`). It therefore needs a working network call; `onFailure` only logs, so a failed call leaves the user at the login page. A guest has no offline path in the original.
- After that the guest token is used for every endpoint. The only guest differences are: protocol status is skipped, Account & Security is not clickable, and Logout is replaced by a Register prompt (`SettingActivity.java:119,230`). `user/synchronizationData?touristUserId=&destUserId=` merges guest data on a later registration.

**For the rebuild: login is not needed for any device page.** Nothing in BLE, watch-binding or earbud-connect code gates on the token.

- `Devicebind.saveToDB` and `QCYWatchBean.saveToDB` persist locally and only skip the upload when not logged in, leaving `isNoUpload = true`.
- The gates that do exist are in `UserFragment` (feedback, profile), `SettingActivity`, `AdvertiseActivity` and `CommonRichTextActivity`.
- `EQInfoFragment.java:227` needs a non-null `userInfo` before loading the EQ market.

What you lose with no session is in section 7.

## 5. Endpoint reference

Legend for the "No account" column:

- **Pre-login**: the original calls it with no token, so it is known to be client-usable without a token. Server acceptance is still unverified.
- **public/?**: the `public/` path prefix suggests no auth is needed. Inferred from the name only.
- **Token**: the original always has a session here. A `user/touristMode` guest token should satisfy it, since guests run the same code; whether a token is enforced server-side is unknown.

### 5.1 Session and profile (host appcontent)

| Method + path | Params | Response (fields used) | No account | Called from |
|---|---|---|---|---|
| GET `user/touristMode[?userId=]` | no token | `data:{token, user:UserInfo}` | Pre-login | `LoginActivity.guestMode` |
| POST `user/login` | JSON `{account*, password*, country}` (* = RSA); phone accounts are `"86"+phone` | `data:{token, user:UserInfo}` | Pre-login, but needs an account | `LoginActivity.loginNew` |
| POST `user/register/regVerCode` | JSON `{type:2, loginType, email, paramType[, thirdPartyId]}` (`email` holds the phone or email) | | Pre-login | `RegisterActivityV2` |
| POST `user/register/doRegister` | JSON `{phone*\|email*, areaCode, type, verCode, password*}`, type 1 = phone | | Pre-login | `HTTPApi.doRegister` |
| POST `user/register/verifyMobilePhoneNumberByLogin` | JSON `{phone+areaCode\|email, loginType, type, paramType, thirdPartyId}` | | Pre-login | `HTTPApi` |
| POST `user/register/forgetPass` | JSON `{phone+areaCode\|email, type, verCode, password*}` | | Pre-login | `ForgetActivity` |
| POST `user/register/reiniciar` | JSON `{phone+areaCode\|email, type, verCode, password*}` | | Token | Change password |
| POST `user/loginOut` | `{}` | | Token | `SettingActivity` |
| POST `user/deleteAccount` | empty | | Token | `WebviewActivity` with protocolType 4 |
| POST `user/getUserInfo` | empty | `data:UserInfo` | Token | `WatchHttpAPI.getUserInfo` |
| POST `user/updateUserInfo` | JSON subset of `{avatar, realName, stature, statureUnit, weight, weightUnit, gender:"1"\|"2", age, updateType:1}`. `age` holds a date like 20010101 or yyyymm; `UserManager.getAge` parses the first 4 digits as year | | Token | `HTTPApi`, `UserInfoActivity3`, `UserInfoV3Activity` |
| POST multipart `public/upload` | `file` parts | `data:{fileName, url}` (`UploadVO`) | public/? | Avatar, feedback images |
| POST `user/synchronizationData?touristUserId=&destUserId=` | empty | | Token | Guest to account merge |
| GET `user/acquisitionprotocol` | | Policy text selected by protocolType: 1 privacy, 2 terms, 4 delete-account notice, 5 contact | Pre-login (linked from Login) | `WebviewActivity.onGetProtocol` |
| GET `user/protocolStatus` | | `data:{userProtocol:0\|1, privacyProtocol:0\|1}` | Token | `V2MainActivity` (non-guests) |
| POST `user/protocolUpdate` | empty | | Token | Same |

`UserInfo` (`model/UserInfo.java`): `userId:int, account, userName, realName, avatar, gender:"1"\|"2", age:int, stature:int, statureUnit:int, weight:double, weightUnit:int, type:int (1 = guest), email, phone, mobile, province, city, address, signature, roleName, usertype, states, authority, loginState, loginIp, remarks, deleted, idCard, unionId, password, cId, eId, nId, qId`. Unit codes follow `updateDefaultUserData`: 1 = metric (160 cm, 50 kg defaults).

### 5.2 Product list and control panel (host api.watch)

| Method + path | Params | Response | No account | Called from |
|---|---|---|---|---|
| POST `product/findProductList` | empty JSON body | `data:{product:"<zip url>"}` | Token (first call is after the session in `DeviceMainFragment.onCreate`, `BindWatchManager.requestAllProductList`) | `WatchHttpAPI.findQcyDeviceListV3` |
| POST form `product/findControlPanels` | `modelId`, `firmwareVersion` | `data:{controlPanel:{...}}` | Token | `ControlpanelJSONManager.requestNewPanelJSON2`, via `WatchHttpAPI.downOneEarphoneNew` |

**Correction to the brief:** `product/findQcyDeviceList` appears only as a log tag. The wire endpoint is `product/findProductList`.

The product flow, in `WatchHttpAPI$6`:

1. POST returns `data.product`, a URL to a ZIP.
2. The ZIP is downloaded to `cacheDir/<hex md5>.zip`. The name is keyed by URL, so a new URL means a new file.
3. It is extracted with a hardcoded ZIP password (falls back to no password). The password is in `WatchHttpAPI.java` in `AnonymousClass6.onResponse`.
4. The first extracted file is copied to `filesDir/json/qcy_products_<lang>.json`.

That JSON has top-level arrays `earphones`, `wactchInfos` (sic), `speaker`, `accessory` (`ControlpanelJSONManager.EARPHONES_KEY`, `WATCHS_KEY`, `SPEAKER_KEY`, `ACCESSORY_KEY`). `WatchHttpAPI.checkLocalData` requires the first two.

Watch entries deserialize to `WatchProductBean`:

```
id, oldId, vendorId:int, flageId:int, title, subTitle, icon, hide:bool, isNew:bool,
profilesActive:int (AllProducts filters on != 1), animation, animationImgZip, animifile,
boxImg, leftImg, rightImg, info, step, hasSwitch, linkProcess:[BindLinkProcess],
autoRateCheck, highestRateOpen, oxygenOpen, oxygenInterval, oxygenStartMinute, oxygenEndMinute,
sedentaryOpen, sedentaryDurationl, sedentaryStartMinute, sedentaryEndMinute,
disturbOpen, disturbStartMinute, disturbEndMinute, handBrightScreenSwitchOpen, stepTask
```

These are per-model default settings, images and bind-tutorial steps. Earphone entries are matched on `vendorID` (`getDeviceJSONFromList`, `checkVendorID`) and fed to `Devicebind.setInfoFromJson`.

**Unknown (requires one captured response):** the real `title`, `flageId`, `linkProcess`, image URLs and defaults for 47860 and 32882.

Control panel: first choice is the cached file `JSONRequestManager.getFunJsonPath(name_vendorId)`, then a per-vendor bundled raw resource from `localJsonMap`, then `R.raw.controlpan_jl` for JieLi devices (`controlpan_default` otherwise). A network refresh then runs unless the cached JSON already exists and the `z` flag is false. Full schema and rendering rules are in the earbuds section of `ui-inventory.md`. `controlpan_jl.json` is the offline fallback for 0x8072.

### 5.3 Device binding (cloud record only)

| Host | Method + path | Params | Response | No account |
|---|---|---|---|---|
| appcontent | POST `devicebind/add` | JSON `Devicebind.toJson()` | | Token; local save works without |
| appcontent | POST `devicebind/del` | JSON `{classMac, otherMac}` | | Token |
| appcontent | GET `devicebind/getUserDevices` | | list of `Devicebind` | Token |
| api.watch | POST `wactchBind/bind` | JSON `QCYWatchBean.toJson()` | | Token; local save works without |
| api.watch | POST form `wactchBind/unbandwactch` | `mac, modelId` | | Token |
| api.watch | GET `wactchBind/getUserWactchDevices` | | `[QCYWatchBean]` | Token |
| api.watch | GET `wactchBind/mac?mac=` | | `data:bool`; false shows `showCheckBindDialog` | Token |
| api.watch | POST `wactchBind/wactchSystem` | JSON `{mac, modelId, vendorId, flageid, <named bean fields>}`: reflective partial update of `QCYWatchBean` settings | | Token |

Every watch setting change also fires `wactchSystem` (`updateWatchInfo`). In a rebuild these can be dropped. The fields are the cloud copy of local settings: `firmwareVersion, autoRateCheck, oxygenOpen, moodPressureOpen, stepTask, calTask, distanceTarget, deviceUnit, deviceHourType, deviceLanguage, handBrightScreenSwitchOpen, offScreenTime, bandLostOpen, maxHeart, minHeart, alertHeartRateOn, sportRemindHeartSwitch, sportRemindHeart, stepTaskSwitch, calTaskSwitch, distanceTargetSwitch, menstrualPeriodLg, physiologicalLg, beforeMenstrualTime, menstrualRemine`, and more.

### 5.4 Firmware (OTA)

| Device | Host | Method + path | Params | Response |
|---|---|---|---|---|
| Watch | api.watch | GET `public/getFirmwareVersion` | `flagId=<flageid>&modelId=<vendorId>&type=2&currentVersion=<fw>&versionName=<deviceName>` | `FirmwareVersionVO` |
| Watch | api.watch | POST `userWatch/setFirmwareUpgradeRecord` | JSON `{modelId:vendorId, mac, oldFirmwareVersion, firmwareVersion, appVersion, otaResult:int, failReason}` | fire-and-forget |
| Earbuds | appcontent | POST `earphoneoOta/findEarphoneoOta` | JSON `{firmwareVersion, modelId}` (skipped if the version is older than `0.0.0.1`) | `data:{state, currentVersion, remarks, firmwareUrl, promptMessage, promptImg}` |
| Earbuds | appcontent | GET `public/forcedFirmwareUpgrade` | `modelId, classMac, otherMac, version, status, desc` | fire-and-forget (status "0" start, "1" done) |

`FirmwareVersionVO`: `firmwareId, flagId, modelId, type, state, deleted, upgradeType, currentVersion, versionName, versionInfo, firmwareUrl, ptime, remarks`, plus nested variants `AP, G, H, T:FirmwareVersionVO` and `R:[FirmwareVersionVO]`, used by non-UTE vendors.

- Watch: an update exists when `firmwareUrl` and `currentVersion` are non-empty (`WatchSetting2VM.getFirmwareVersion`). `WatchOTAActivity` downloads `firmwareUrl` to `filesDir/<modelId>_<version>.bin` and shows `remarks`. An optional `warnmsg` JSON field drives the warning dialog. Note the watch check sends `vendorId`, not `modelId`, in the `modelId` param; which value that holds for S7 comes from the product JSON.
- Earbuds: `data` has `state, currentVersion, remarks, firmwareUrl, promptMessage, promptImg` (`OTAActivity`, `JLDFUOTAActivity`). An update is available when `state == "1"` (`SingleKVItemView.AnonymousClass2`), and the file comes from `firmwareUrl`. The red-dot dialog shows once per `SPKEY_SHOWFIRMWAREDIALOG + bleMac + "_" + version`.

No account: `public/?`. `findEarphoneoOta` is not under `public/`, so Token.

Direct download URLs (firmware, dials) are fetched with no auth logic beyond what the file host requires.

### 5.5 Dials (host api.watch)

| Method + path | Params | Response | Used by | No account |
|---|---|---|---|---|
| GET `userWatch/getStyleNameList` | | style list | `requestDialStyle` | Token |
| GET `userWatch/getWatchDialListByTypeNew?modelId=` | | `data:[...]` grouped sections | `DialMarketActivity`, cached 72 h under `cache_watch_dial_data` | Token |
| GET `userWatch/getWatchDialListByType?modelId=&styleType=&pageSize=21&pageNum=` | | `rows:[DialCardBean], total` | `DialOnLineListActivity` | Token |
| GET `userWatch/getWatchDialList?modelId=` | | `data:{history:[...]}` | `DialLocationActivity`, `QCYWatchManager:5210` | Token |
| GET `userWatch/getWatchDialIds?modelId=&ids=a,b` | | dial records for ids reported by the watch | `getFaceDialWithIDS` | Token |
| POST form `userWatch/setWatchDial` | `id` | record a dial install | `DialInfoActivity` | Token |
| POST form `userWatch/deleteWatchDialRecord` | `id=a, b` | | `deleteWatchDialRecord` | Token |

`DialCardBean`: `id, name, desc, url (binary), preview, previewImg, resolution, chip, fileSize, downloads, used, level, modelId, modelName, styleName, styleType, type, sortPage, status, language, createTime, updateTime`. `DialOnLineVO` is the same shape.

`styleType`: 0 all, 1 art/modern, 3 classic, 4 attack, 5 sports (`AppConstants.WatchDialType`). Cache TTL is 259200 s. The file itself is `DialCardBean.url`, passed to `QCYWatchManager.syncWatchDial`. Custom dials need no cloud.

`IWatchService.obtainWatchDialTypeList` exists but has no call site.

### 5.6 Weather, FAQ, misc watch (host api.watch)

| Method + path | Params | Response | No account |
|---|---|---|---|
| GET `watch_weather/findWatchWeathers` | `locationId=<lon>,<lat>&modelId=&source=` (source 1 UI, 2 watch-requested sync; UTE calls with 2 at `UTEWatchManager.java:601`). No `lang` query param | `WeatherBean` | Token |
| GET `userWatch/getWatchFAQ?type=` | | HTML/text health explanations for `HealthExplainDialog`, `HealthWebActivity` | Token |
| GET `public/getCallerReminderGuide?modelId=<vendorId>` | | `data:string`, call-remind guide | public/? |
| GET `watchSportType/list?model=` | | sport type list (`SportType`) | Token |
| POST `watchSportType/groupingList?model=` | | `SportsGroupVO{defSports:[{groupingId,name,sportTypes:[SportsTypes]}], usersports:[SportsTypes]}` | Token |
| POST `watchSportType/addUserSports` | JSON `[SportsTypes]` | `data:int` | Token |
| POST `homePage/findUserWactchHome?modelId=` | | `[WatchHomeCard]` with card order | Token |
| POST `homePage/addUserWactchHome` | JSON `[WatchHomeCard]` | | Token |
| GET `userWatch/getWatchHomePageUserLog?mac=&modelId=&endTime=<ms>` | | `WatchHomeData` | Token |
| POST `userTarge/addWactchUserTargets` | JSON `SportTargets{mac, modelId, type, targetCalories, targetDistance, targetDuration}` | | Token |
| POST `userTarge/findWactchUserTarget?mac=&modelId=` | | targets | Token |

`WatchHttpAPI.getWeatherInfo` silently does nothing when no watch is bound, because it needs `getCurrentDevice().getModelId()`. Weather is cached 30 min in memory and pushed to the watch at most every 5 min unless forced (`WeatherManager.getWeatherFromLocalation`). Location goes through `GpsUtilsKt.converterQLatLng` before the call.

`WeatherBean`: `latitude, longitude, updateTimeMillis, nowWeather{aqi, cityName, cloud, dew, feelsLike, humidity, icon, obsTime, obsTimeLong, pm25, precip, pressure, temp:int, text, vis, wind360, windDir, windScale, windSpeed, weatherHour:[{fxTime, temp, text, icon, ...}]}, weather:[{fxDate, tempMax:int, tempMin:int, iconDay, iconNight, textDay, textNight, sunrise, sunset, moonrise, moonset, moonPhaseIcon, humidity, precip, pressure, uvIndex, vis, cloud, wind*Day, wind*Night}], tideDay:[{tideHourly, tideTable}]`. The names match the QWeather (hefeng) schema, and `icon` codes are QWeather-style.

### 5.7 Health data sync (host api.watch)

| Method + path | Params | Response | No account |
|---|---|---|---|
| POST `userWatch/addNewWatchUserLog` | JSON array of `WatchDataCollection` | | Token |
| POST `userWatch/addWatchUserLog` | same (older; no call site found) | | Token |
| POST `runWatch/add` | JSON array of `WatchDataCollection` with `type:8` | | Token |
| GET `userWatch/getWatchLogTime?mac=` | | last upload time | Token |
| POST `userWatch/getWatchUserLog` | JSON `{modelId, deviceName, mac, type, firmwareVersion, time:"yyyyMMdd-yyyyMMdd"}` | `WatchDataBean` | Token |
| POST `userWatch/getWatchUserLog` | same plus `formatDate:1`, without firmwareVersion | `HealthDateBean{date:[yyyyMMdd]}`, days with data, for the calendar dialog | Token |
| POST `userWatch/deleteWatchUserLog` | JSON `{modelId, time, mac}` | | Token |
| POST form `runWatch/findSportsModesInfos` | `type, startTime, endTime (yyyyMMdd), mac, pageSize, pageNum` | `AllSportDataBean` | Token |
| POST form `runWatch/findSportsModesAndActivity` | `type:-1, startTime, endTime, mac` | `AllSportDataBean` | Token |
| GET `runWatch/findSportsModesAndActivityDate?type=-1&startTime=&endTime=&mac=` | | `{data:[dates]}` | Token |
| GET `runWatch/delayuploadingtrajectory?trajectoryId=&path=&mac=` | | | Token |
| POST `runWatch/delayuploadingtrajectoryNew` | JSON `[{path, mac, startDateTime, endDateTime}]` (`GpxFileVO`) | | Token |

`type` values: 2 heart rate, 3 SpO2, 4 sleep, 5 steps/activity, 6 blood pressure, 7 mood/pressure, 8 sport, 11 respiration.

`WatchDataCollection`: `mac, modelId, deviceName, watchName, firmwareVersion, bluetoothVer, deviceType, appVersion, varsionInfo, type, createTime, step, calories, distance, stepTarget, kcalTarget, durationTarget, distanceTarget, rateDayData, rateMinuteData, averageRate, highestRate, lowestRate, bloodOxygens, avgBloodOxygen, minBloodOxygen, maxBloodOxygen, bloodPressures, highAvg/highMax/highMin, lowAvg/lowMax/lowMin, moodPressureFatigueInfos, moodPositive, moodNegative, moodCalm, pressureAvg/Max/Min/Current, respiratoryrateAvg/Max/Min/Current, breatheBeans, sleepAnalysiss, activitys, sportData, rideData, swimData`.

`WatchDataBean` adds server-computed aggregates: `count{...}`, `status{...}`, `mongoUserWatchLogs:[WatchDataCollection]`, `avg, max, min, highAve, lowAve, deepTimeAvg/Prop/Status, lightTimeAvg/Prop/Status, remAvg/TimeProp/Status, awakeAvg/TimeProp/Status, sleepTotalTimeAvg/Status, beginTimeAvg/Status, endTimeAvg/Status, starlevel:float, starlevelmessage, totalCalories, totalDistance, totalStep, restingState, fatBurningStatus, cardiopulmonaryStatus, anaerobicState, limitState, positive, negative, calm, normal, easy, medium, high, ...`.

**Critical consequence.** `QCYWatchManager.getWatchData` reads the local DB only when the query is exactly today and the type is 2, 3, 7 or 11. All other queries (any past day, every week and month view, sleep and steps for any range) go to `userWatch/getWatchUserLog`. The aggregates above (`starlevel`, zone splits, sleep status) are computed on the server. A no-cloud rebuild has to keep history locally and recompute them. Which ones can be reproduced is in `local-data.md`.

`AllSportDataBean`: `month, totalexercise, totalsports, sportsModesInfos:[SportsModesInfo{id, type, mac, modelId, calories, distance, step, createTime, deviceName, deviceType, watchName, firmwareVersion, varsionInfo, appVersion, bluetoothVer, userId, sportData:[SportData]}], sportsModesDates, sportsModesDateslt`.

### 5.8 Menstrual and contacts (host api.watch)

| Method + path | Params | Response | No account |
|---|---|---|---|
| GET `menstruation/showFirstSettingInterface` | | `MenstrualResp{id, userId, status, type, createTime, menstrualStartTime, menstrualEndTime, menstrualPeriodLg, physiologicalLg, beforeMenstrualTime, reminderSwitch}` | Token |
| POST `menstruation/addFirstUserMenstruations` | JSON `{menstrualPeriodLg, physiologicalLg, beforeMenstrualTime, reminderSwitch}` | `data:int` | Token |
| POST `menstruation/updateUserMenstruations` | JSON the same plus `id` | `data:int` | Token |
| GET `contacts/findUserContacts` | | `[ContactsVO{id, uid, identifier, name, phone, type, status, createTime}]` | Token |
| POST `contacts/addUserContacts` | JSON `[{identifier, name, phone}]`; `WatchHttpAPI.addUserContacts` sends a single object | | Token |
| DELETE `contacts/deleteUserContacts?id=` | | | Token |
| GET `contacts/findUserEmergencyContact` | | same shape | Token |
| POST `contacts/addUserEmergencyContact` | JSON list | | Token |
| DELETE `contacts/deleteUserEmergencyContact?id=` | | | Token |

Both features can be fully local. Contacts are stored in the cloud only as a convenience; the data that matters is pushed to the watch over BLE.

### 5.9 Earbuds content (host appcontent)

| Method + path | Params | Response | No account |
|---|---|---|---|
| GET `public/findSoundMarkets` | `sortType, pageNum, pageSize (EQ tab: 0,1,8), uid, classMac, otherMac, modelId, firmwareVersion` | Rows carry `id, name, sysEq` (JSON string parsed as `SoundMarketBean{name, img, type, character, eqs, freq, maxdb, mindb, count, sys_eq:[...]}`), `useornot` | public/? |
| POST `public/useSoundMarket` | JSON `{useId, soundEffectId, earphoneName, classMac, otherMac, sysEq, name}` | | public/? (client also needs `userInfo`) |
| POST `public/updateUseSoundMarket` | JSON map | | public/? |
| POST `soundEffectLike/givethethumbsup?likedSoundEffectId=&classMac=&otherMac=` | empty | | Token |
| POST `soundEffectLike/cancelLike?...` | empty | | Token |
| GET `earphoneTheme/findEarphoneThemesTwoNew?earphoneName=` | | `CategorythemesData{themes:[{categoryName, categorythemes:[Categorytheme]}], use:UseTheme, festivalThemes, useFestival}` | Token |
| GET `earphoneTheme/useEarphoneTheme?themeId=` | | | Token |
| GET `cuetone/findAllEarphoneCuetones?modelId=&useVersion=&appVersion=4.0.7` | skipped if version is `0.0.0` | tone/voice list | Token |
| GET `cuetone/useuserEarphoneCuetones?modelId=&cuetoneItemId=` | | | Token |
| GET `cuetone/useuserEarphoneCuetones?pairingName=&modelId=&classMac=&otherMac=` | rename reporting | | Token |
| GET `pairingName/findAllPairingNames?modelId=` | | preset names | Token |
| GET `music/earphoneMusic?modelId=` | | `MusicInfoFileVO`-like list | Token |
| POST `public/systemMode` | JSON `{modelId, classMac, otherMac, value, type, cmdid, cmdName}` | analytics for setting changes | public/? |
| POST `public/Keysetting` | JSON `{eventName, type, cmd, cmdName, classMac, otherMac, modelId}` | analytics for key remap | public/? |

The sound market (EQ market) UI only appears for the zh locale, so it can be dropped for an English-only rebuild. Separately, `SingleButtonItemView.useSoundMarket` dereferences `UserManager.getUserInfo()` during Reset; the rebuild must not tie Reset to a logged-in user.

Note that `HTTPApi.getAllThemeListV2` and siblings are built with a leading `/` (`/earphoneTheme/...`), giving a double slash after the host: `https://appcontent.qcy.com//earphoneTheme/...`. Keep that in mind if the server treats it differently. `IEarphoneService.findEarphoneThemesTwoNew` has no call site.

`Categorytheme`: `id, name, image, buttonColor, fontButton, fontColor, categoryName, def, defType, type, status, remark, startTime, endTime, createTime, updateTime`. `UseTheme`: `id, themeId, themeName, image, buttonColor, fontButton, fontColor, defType, deviceType, status, uid, useTime, remark`.

### 5.10 User-support content (host appcontent)

| Method + path | Params | Used by |
|---|---|---|
| GET `public/findQcyUserFeedbackType` | | Feedback question types |
| POST `public/addQcyUserFeedback` | JSON `CommitBean{account, contactDetails, content, deviceInfo, deviceType, images, type, uid}` | Feedback submit |
| GET `public/findQcyUserFeedbacks?uid=&pageNum=&pageSize=10` | | My feedback |
| GET `user/getMessageList?country=&type=&pageNum=&pageSize=10` | | `MineNewsActivity` |
| GET `user/getUserMessageCenter?country=` | | Red dot on Me |
| POST form `user/setHaveRead` | `id, type` | Mark read |
| GET `user/notifyAlter?country=&ids=` | | Startup announcement dialog (`PushInfoBean`) |
| GET `user/getChargeRemind?country=` | | Startup dialog |
| GET `user/earphoneNotifyAlter?modelIds=` | | Startup dialog per earbud model |
| GET `user/cleantextNotice?modelId=` | | Clears that notice |
| GET `public/viewStartPage_new?userId=` | | Splash ad; excluded, listed because it is called on first run with no token |
| GET `advertClickLog/userLoginTimeLog` | | Login analytics; excluded |
| GET `version/getNewVersion?type=0` | | App update check, `UpdateTools` |

All `public/*` here are public/?; the others are Token.

## 6. Which endpoints the rebuild actually needs

Treat these as the "keep the cloud" shortlist, if the owner chooses to keep cloud calls at all. All others are replaceable locally.

| Need | Endpoint | Offline alternative |
|---|---|---|
| Watch firmware | `public/getFirmwareVersion` | None |
| Earbud firmware | `earphoneoOta/findEarphoneoOta` | None |
| Online dials | `userWatch/getWatchDialListByTypeNew`, `...ByType` | Custom dial plus any bundled dial only |
| Weather | `watch_weather/findWatchWeathers` | Any weather API with mapping to the watch's weather codes (see BLE docs) |
| Sport type list | `watchSportType/groupingList` or `/list` | Hardcode after capturing it once |
| Product metadata | `product/findProductList` | Bake the two devices' entries in after capturing them once |
| Control panel | `product/findControlPanels` | `controlpan_jl.json` (fallback) or a captured copy |
| EQ market, themes, tones, music | Section 5.9 | Drop, or bundle |
| Session | `user/touristMode` | Needed only for the Token endpoints above |

Suggested session approach: call `user/touristMode` lazily, store the token, and reuse `userId` on later calls as the original does. The app remains usable if it fails. The owner should decide whether that is acceptable against QCY's terms of use.

## 7. What stops working with no session or no cloud

- History charts for anything other than today's HR, SpO2, stress and respiration, unless stored locally.
- Server aggregates: sleep star level, HR zones, mood splits, and period totals in `WatchDataBean`.
- Sport list and sport records. `requestSportDataFromServer` is server-only, with no local read path in the original.
- Firmware update checks, dial market, weather.
- Earbud panel updates, market EQ, tone list, themes.
- Multi-device restore: `WatchUitls.deleteAllLocalData()` runs on login, and the lists then come from the cloud.

## 8. Secrets and credentials: locations only

Values intentionally omitted.

| Item | Location |
|---|---|
| Google Maps API key | `AndroidManifest.xml`, meta-data `com.google.android.geo.API_KEY` |
| AMap key | `AndroidManifest.xml`, meta-data `com.amap.api.v2.apikey` |
| WeChat AppId/AppSecret | `ui/user/LoginActivity.java` near line 250 (excluded feature) |
| MobTech/ShareSDK, HMS, MiPush, OPPO, FCM config | Manifest meta-data, `assets/ShareSDK.xml`, `agconnect-core.properties` (excluded) |
| RSA public key for credentials | `http/EncryptUtils.java` `PUBLIC_KEY` (first-party) |
| Product ZIP password | `v3ui/mamager/WatchHttpAPI.java`, `AnonymousClass6.onResponse`, `new ZipFile(file, new char[]{...})` (first-party) |
| UTE SDK credentials, if any | Left to the BLE worker |

## 9. Excluded endpoints

Not needed for these two devices: `user/auth/loginForWx`, `loginForMicroBlog`, `loginForFacebook`, `bindMobilePhoneNumberOrEmail` (third-party login), `public/findTop` (Discover), `public/productManualsList`, `productManualsByType`, `sceneDescriptionsList`, `commonProblemsList`, `headphoneReviewsList`, `videoList` (Discover content; videos are only reachable there), `public/mine_new` (banner, zh only), `public/updateOnoff` (push switches), `advertClickLog/addAdvertClickLog`, `devicebind/getAiCode`, `devicebind/getModelAiOnOff` (AI assistant).

`watchElpo/findWatchElpo` (GPS ephemeris; `Elpo{name, url, filePath}`) is called only from `QCWearCallback`/`QcWearWatchManager`, not from the UTE path, so it does not apply to S7 as far as this code shows.

## 10. Unknowns

- Whether the server enforces a token on any given path. Needs traffic from the owner's own devices.
- Real responses for `findProductList` and `findControlPanels` for 47860 and 32882.
- Response body of `getWatchFAQ`, `getWatchHomePageUserLog` detail fields beyond the beans, and `getStyleNameList`.
- Whether the guest token is long-lived. No expiry is handled client-side.
- Whether the server still accepts `app_version` values other than current, and how it behaves with plaintext credentials under the 4.0.0 gate.

STATUS: COMPLETE
