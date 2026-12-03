# QCY UI inventory (v4.0.7 build 717)

Scope: rebuild for watch model 47860 (S7, QCY Active GT, UTEWatchManager) and earbuds 32882 / 0x8072 (QCY Buds ANC, JieLi, v2ui UI). Source paths are relative to `com/qcymall/`. Layout names are real resource names, and `key="..."` shows the English value from `strings.en.json`.

Contents:

1. Top-level structure (this part): launch, tabs, adding devices, switching devices, Me tab, excluded items
2. Theme tokens and shared components
3. Watch home, health and sport, including the chart table
4. Watch settings, dials, OTA, device info
5. Earbuds, including the config-driven control panel

## 1. Top-level structure

### 1.1 Launch flow

Entry activity: `ui/FirstStartActivityV2` (layout `activity_first_start_v2`, theme `WelcomeContentOverlay`). Deep link `qcyapp://com.qcymall.qcyapp/open*` targets the same activity.

```
FirstStartActivityV2
├─ first run (SPKEY_SECONDRUN false)
│    Consent card (#dialog_layout) over the splash
│    Agree    -> initSDK, set SPKEY_SECONDRUN, BackgroundSettingActivityV2(StartType=1) -> LoginActivity
│    Disagree -> finish (app exits)
└─ later runs
     Card hidden. If token present, load earphone list in background.
     If SPKEY_NOTIFY_ZXXX and cached json/advertise.json: AdvertiseActivity (excluded)
     isLogin() ? V2MainActivity : LoginActivity
```

Splash layout: `v2_firststart_tip` "be creative go beyond" (12sp, colorText1) and `mipmap/pic_start_logo`.

Consent card `#dialog_layout`, `bg_card_white`:

- Title `dialog_tip_title` "Warm notice", 16sp.
- Scrollable `#info` with `firststart_dialoginfo`. Links: `fwtk` opens terms, `yszc` opens privacy, `mob` opens the Mob policy (drop this).
- Button `dialog_agree` "Agree", `selector_firststart_okbtn`.
- Text button `dialog_disagree` "Not agreed", colorText3.

The rebuild can keep this card but needs its own policy text, since the originals come from `user/acquisitionprotocol`.

### 1.2 First-run permission guide: BackgroundSettingActivityV2

Layout `activity_background_setting_v2`. A step wizard using one image (`#step_imgview`), one text (`#step_infotext`), and buttons shown per step from `BackgroundSettingViewData.curStep`. With `StartType=1` the back button is disabled and finishing goes to Login. Also reachable from Settings ("QCY APP background running settings"), where finishing simply closes.

| Step | Image | Text | Button (handler) |
|---|---|---|---|
| 0 | `help_01` | `backset_step1` "To enjoy pop-up, please keep APP running in the background and lock it in task list" | `common_next` (`onNextPageAction`); `backset_lookstep` opens the step video `CommonVideoActivity` |
| 1 | `help_04` | `backset_step2` | `backset_closebattery` (`onBatterySettingAction`: `ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`). Auto-advances in `onResume` once granted |
| 2 | `help_01` | `backset_step5` + `txt_location_tip2` | `backset_goto` (`onLaunchAction`, vendor auto-start page). Advances on resume |
| 3 | `help_02` | `backset_step3` | `backset_goto` (`onPopAction`: overlay permission via `FloatWindowPermissionChecker`). Finishes on resume once granted |
| 4 | | | `backset_permission` (`onPositionAction`). Unreachable from the Next flow, because `onNextPageAction` jumps from 4 to 5 |
| 5 | | | `common_finish` (`onFinishAction`), goes to Login when `StartType=1` |

`backset_skip` "Skip" is shown on steps 1 to 4 and just advances one step (it calls `onNextPageAction`). Overlay permission only feeds the earbud pop-up window (`BluetoothDisplayService`). See `android-platform.md`.

Runtime permissions after login:

- `POST_NOTIFICATIONS` on V2MainActivity create (API 33+).
- 5 s after create: if scan permission is missing and a device exists, `BaseActivity.requestBleScanPermission()` shows a rationale (`permission_tip_blescan` on API > 30, `permission_tip_local` before) via `TipPermissionUtils`. A denial shows an XPopup confirm titled `dialog_premission_title`, offering to go to settings.
- If granted: `BleScanManager.scanBleDevice(true)`.

### 1.3 Login, register, forgot password

**LoginActivity** (layout `activity_login_v2`, singleTask). Top to bottom:

- `#login_info` heading, 20sp.
- `#userphone_text`, phone/email switch. Hidden outside CN (`LanguageUtil.getPhoneFlag()` false), which forces email mode.
- `#username_layout`: `#countrycode_textview` "+86" (opens country picker `com.sahooz.library.PickActivity`), `#phone_inputtext` (`login_phone_hint`), `#email_inputtext` (`user_login_inputemail`).
- `#password_inputtext` (`user_login_inputpwd`), eye `#emailpwdlook_check`, clear `#clear_password`.
- Row: `register_new_account` "Register new account", `login_forget` "Forgot password".
- `#login_btn` `login_logintitle`, `shape_black_25` with yellow text `v2_qcy_yellow`.
- `#bottom_info_layout`: `#checkbox` (`login_check_box`) with `login_uinfo` links. Not ticking triggers a shake plus a 2 s red outline (`bg_react_5`), and blocks login.
- `#other_login_btn`: WeChat, Weibo, Facebook (excluded).
- `#guest_tv` `login_as_guest` "Tourist Mode", visible when language is not `zh`. Shows a 10 s `WaitDialog` with `dialog_loading`.

Toasts: `toast_login_erroremail`, `toast_errorphone`, `toast_login_errorpwd`, `emailaddress_error`. See `cloud-api.md` section 4 for the session model.

On success (`loginSuccess`): save user and token, call `WatchUitls.deleteAllLocalData()`, re-init the Retrofit client, reload the earbud and watch lists from cloud, go to V2MainActivity.

**RegisterActivityV2** (`activity_register_v2`): `#deviceicon_img` back (`v2ic_left`), `#login_info`, `#change_register_type_btn`, phone/email input, `#verifycode_layout` with `#getemailverify_text` `register_info3` "Access CAPTCHA", password with `password_tips`, `#register_btn` `register_action`, agreement row.

**ForgetActivity** (`activity_forget`): `layout_title`, email or phone, code, password, `password_tips`, `#reset_btn` `forget_button` "Confirm". `isReset=true` from Account & Security uses `user/register/reiniciar`.

**Rebuild recommendation:** skip this block, or make it optional and hide all of it behind a "Sign in" row in Settings. See 1.8.

### 1.4 Main shell: V2MainActivity

Layout `activity_v2_main`: `#main_layout` fragment container plus `#bottom_tab_layout` (`tab_shadow` background, 60dp bottom padding reserved).

| Tag | View | Label | Fragment | Status for rebuild |
|---|---|---|---|---|
| 0 | `tab1_layout` | `devices` "Device" | `DeviceMainFragment` | Keep |
| 4 | `tab5_layout` | `v2_tabbar_ai` "Smart Assistant" | `AiFragment` | Excluded. Always `gone` in the google flavour: `BuildConfig.FLAVOR.equals(BuildConfig.FLAVOR)` is always true at `refreshAIShow` |
| 1 | `tab2_layout` | `v2_tabbar_discover` "Discover" | zh: `ContentFragment3`; other locales: `JPContentFragment` (web site) | Excluded |
| - | `tab3_layout` | `v2_tabbar_shop` "Shop" | `onShopAction` opens a web shop | Layout `gone`; excluded |
| 3 | `tab4_layout` | `v2_tabbar_me` "Me" | `UserFragment` | Keep |

Tabs are CheckBoxes with a top drawable and `v2_tintcolor_tabbar` text, 10sp. The red dot views `tabN_flagview` use `v2_flag_red_3`.

For two devices the shell becomes two tabs, **Device** and **Me**.

Behaviours to keep:

- Back on any tab other than Device returns to Device. Back on Device defers to fragments and then `moveTaskToBack(true)`, so the app is not closed.
- Bottom tab hides on detail pages inside the Device tab: `showbBottomTab(false)` or `EventBusMessage(1101)`.
- Status bar colour changes per tab. Device tab: white (one device) or `color_F1F3F5` (both devices). Me: `colorOnPrimary`.
- `startService(WatchBackgroundService)`, `QCYWatchManager.reconnectWatch(null)` when scan permission exists, and a Bluetooth adapter-on receiver that restarts scanning.
- `intent.showPage` selects the Device tab and opens the earbud page at the given index.

Startup dialogs (excludable; all server-driven): `user/protocolStatus` protocol update dialog, `notifyAlter`, `getChargeRemind`, `earphoneNotifyAlter` (`ServerDialog`).

### 1.5 Device tab: which page is shown

`DeviceMainFragment` (`fragment_device_v2`, only `#content_layout`) overlays four child fragments and shows one, based on `checkMainFragmentShow(showEarPhone)`:

```
hasWatch = curWatchBean != null
hasEar   = earphone list non-empty or curDevice != null

hasWatch && hasEar && !showEarPhone -> WatchEarphoneInfoFragment  (combined dashboard)
hasWatch && hasEar &&  showEarPhone -> DeviceInfoFragment (earbud page, bottom tab hidden)
hasEar only                         -> DeviceInfoFragment (bottom tab shown)
hasWatch only                       -> WatchInfoFragment  (bottom tab shown)
neither                             -> NoListMainV3Fragment
```

`BleScanManager.setPauseScan(true)` applies only in the watch-only case, because scanning exists for earbuds.

Navigation between them uses EventBus:

| Code | Meaning | Action |
|---|---|---|
| 68 | `EVENT_ACTION_REFRESHMAIN_VIEW` | `showEarPhonePage=true`, then re-evaluate. Sent after adding earbuds or on login/logout |
| 1101 | `EVENT_GO_WATCH_PAGE(Boolean onlyWatch)` | Show watch page. With `false` the bottom tab hides, so it is a detail page |
| 1102 | `EVENT_GO_WATCH_EARPHONE_PAGE` | Back to the combined dashboard |
| 1103 | `EVENT_GO_EARPHONE_PAGE` | Show earbud page as a detail page |
| 1104 | `EVENT_REFRESH_DEVICEMAIN_FRAGMENT2(Boolean)` | Set flag and re-evaluate. Sent after binding a watch with `false` |

**So with both devices bound, the home is a combined dashboard and each device page is a push from it.** Transitions use the scale animations `anim_scale_watch_up/down` and `anim_scale_device_up/down`. In Expo, that maps to a single Device stack: Dashboard then WatchPage or EarbudPage, with a tab-bar hide on the pushed pages. `WatchEarphoneInfoFragment` and `WatchInfoFragment` are detailed in section 3, `DeviceInfoFragment` in section 5.

**One watch at a time.** `QCYWatchManager.getCurWatchBean()` is a singleton, and `BindWatchManager.checkOneWatchBind(activity)` blocks binding a second watch. Earbuds keep a history list with one current device (`EarphoneListManager.getCurDevice()`, `getHistoryDeviceArray()`).

On create, the fragment also: reconnects current earbuds over BLE (10 s timeout), calls `requestAllProductList`, and when the watch record is already uploaded, calls `wactchBind/mac`. If `data` is false it shows `showCheckBindDialog` with `watch_bound_by_someone`.

### 1.6 Empty state and adding a device

**NoListMainV3Fragment** (`fragment_v3_nolistmain`):

- `#location_toolview` `toolview_scandevice` "Please permit searching device to connect", shown until scan permission exists. Tap requests it.
- `#nolist_pic` `v2pic_nolist`.
- `#welcome_text` `v3_nolist_wecome` "Welcome", 30sp.
- `#tip_text` `v3_nolist_tip` "Let's start by adding a device", 16sp, `color_999999`.
- `#down_image` `v2ic_nolist_down`.
- `#add_device_layout` (`shape_black_28`, `icon_home_add`, `add_device` "Add device", 16sp white) goes to ScanAllDeviceActivity.

**ScanAllDeviceActivity** (`activity_scan_all_device`), the unified add screen, top to bottom:

1. Title bar: `#back_iv`, `add_device`, `#qrcode_iv` (QR, excluded).
2. `#location_toolview` if no scan permission.
3. `#ripple_animationview` (RippleShapeAnimationView2) scanning animation, with `#tip_marqueeView` tips over `v2bg_roll`.
4. `#scan_rv`: grid of found devices, `item_scan_all_device` (circular `#device_icon` on `shape_round_white`, `#name_tv` 11sp). Hidden while empty.
5. `#add_title` `add_manully`.
6. `#add_card_layout`: `#add_watch_layout` (`icon_add_watch`, `add_your_watch` "Add watch") and `#add_earphone_layout` (`icon_add_earphone`; label is `add_your_earphone & txt_products_speaker`).
7. `#all_products_layout` `all_products` opens AllProductsActivity.

Logic:

- Scan results arrive by EventBus. `foundWatch` matches `BindWatchManager.setInfoFromJson(bean, allWatchs)`, and `foundEarphone` matches on `vendorIdInt` against the product JSON (`checkVendorID`). **A scanned device with no product-JSON match never appears.** In the rebuild, hardcode a filter for the two ids.
- `checkListOnLine` / `startCheckThread` age out stale entries.

Tap on a scanned **watch**: `checkOneWatchBind`, `setBindingWatchProduct`, then `BindingActivity`. See section 4.

Tap on a scanned **earbud** (`onClickEarphone`): no pairing wizard. Add to the list, set as current, post `EventBusMessage(93)` and `(68)`, set `BluetoothDisplayService.noPopDevice`, then `BTManager.searchAndConnectBT(device, false)` does the classic BT bond and connect. The user returns straight to the earbud page. OTA-only devices go to DeviceVersionOnlyActivity.

After a watch binds: `BindWatchUtils` opens `UserInfoV3Activity` unless gender, weight and height are all set. It then posts 1104 with `false` and clears the bind stack.

**UserInfoV3Activity** (`activity_user_info_v3`), post-bind profile prompt: `tip_tv` `give_us_some_your_basic_information`; two cards `#man_layout` / `#woman_layout` (`icon_info_man`, `icon_info_woman`, selected `icon_info_selected`); `#birth_layout` (`icon_info_birth`, `date_of_birth`, value 24sp); `#height_layout` (`icon_info_height`, `your_height`, default 160 cm); `#weight_layout` (`icon_info_weight`, `your_weight`, default 50 kg); `#done_tv` `done`. Each row opens BirthDialog, HeightDialog or WeightDialog from `v3ui/weight/`. Defaults on missing values: weight 50, height 160, birth 200001, gender "1". The values feed the watch's user-profile command, so keep this screen.

**AllProductsActivity** (`activity_all_products`): `#title_bar` with search toggle, `#type_recylerview` categories (`earphone`, `watch`, `txt_products_speaker`, `txt_products_accesssory`) and `#productlist_recylerview`, filtered by `hide` and `profilesActive`. Not needed with two fixed devices; replace with a static choice of the two products.

### 1.7 Device list: DevicesListActivity

Reached from Me > Devices. `activity_devices_list`: `layout_title` titled `devices`, `SlideRecyclerView` of `item_devices` (`#device_image`, `#device_name`, `#device_state`, swipe reveals `#delete_button` `common_delete` on `shape_red_delete`). The watch is row 1, earbuds follow.

Delete: earbuds call `devicebind/del`, then `EarphoneListManager.deleteEarphone`; watch calls `QCYWatchManager.unBindCurDevice`, which calls `wactchBind/unbandwactch` and unbinds. Earbud deletion only happens if the network call succeeds (a failure shows a toast), so a rebuild must delete locally.

### 1.8 Me tab: UserFragment

`fragment_user`. Top to bottom:

- `#user_layout` header: `#usericon_img` avatar, `#username_text` (default "QCY USER", `sp_18`), `#info_text` `user_lastuse` "Device · %s" with the count of earbud history plus 1 if a watch is bound, `#person_main` `homepage` "My Profile" with `#right_image` chevron, and `#message_image` `mipmap/message` to MineNewsActivity with an unread dot.
- `#banner_layout`: banner carousel (ads, zh only; excluded).
- `#health_rootlayout` `shape_white_12`, a 4-across grid, **visible only when a watch is bound**: `#devices_layout` (`user_devices`, `devices`) to DevicesListActivity; `#exercise_layout` (`user_exercise`, `exercise`) to SportActivity, with a toast if no watch; `#health_layout` (`user_health`, `health`) to HealthV2Activity; `#target_layout` (`user_target`, `target`) to WatchTodayTargetActivity.
- Card `shape_white_12` of plain rows: `#help_txt` `user_help` (web help), `#yijian_text` `content_faceback` (zh only), `#about_txt` `setting_about`, `#setting_text` `user_setting`.

Gates: tapping the header with no session goes to Login, otherwise UserInfoActivity3. Feedback also requires a session.

Note that with only earbuds bound, the Me grid is hidden, so Devices is unreachable from here. The rebuild should always show Devices.

### 1.9 Profile: UserInfoActivity3

`activity_user_info`, `layout_title` then rows (14sp label black, 12sp value `#606163`, chevron `icon_right`):

| Row | Id | Action |
|---|---|---|
| `avatar` | `#avatar_layout` / `#usericon_img` | Pick and crop, `public/upload`, `user/updateUserInfo`. Keep locally |
| `nickename` | `#nickname_layout` | EditNicknameActivity (`activity_edit_nickname`) |
| `phonename` | `#phone_layout` | Read only, no chevron |
| `gender` | `#gender_layout` | GenderDialog |
| `date_of_birth` | `#birthday_layout` | BirthDialog |
| `height` | `#height_layout` | HeightDialog |
| `weight` | `#weight_layout` | WeightDialog |

Changes go to `HTTPApi.updateUser*`, then `UserManager.set*`, then re-sync to the watch.

### 1.10 Settings: SettingActivity

`activity_setting_detail`, title `user_setting`. Top to bottom:

- `#account_layout`: `account_and_security` to AccountActivity. Not clickable for guests.
- `#music_control_layout`: `music_control_suspension` "Music control with assistivetouch", Switch. SP `MUSIC_CONTROL_SHOW`, default true. Posts event 76. A floating window feature; see `android-platform.md`.
- `#background_localation_layout`: `v2_setting_recordlocation` "Record current location when device disconnects", Switch. SP `SPKEY_BACKGROUND_LOCALATION`, default false. Feeds "find my earbuds", `LocalMapActivity`.
- `#notification_layout` (zh only): push switches. Excluded.
- `#content_layout`: `#theme_text` `custom_popwindow` (`gone`), `setting_backgroundrun` to BackgroundSettingActivityV2, `user_clear` "Clear Cache".
- `#exit_login_text` `user_exit` "Logout", `shape_fff_20`, text `#fa6565`. Shows `register_title` for guests.

Dialogs: Clear Cache is `clear_dialog_title` with `button_ok` / `dialog_cancel`; on OK it clears SP keys `SPKEY_DONOT_SHOW_ME_AGAIN`, `SP_TODAY_GOAL_STEPS`, `SP_TODAY_GOAL_CALORIES`, `SP_TODAY_GOAL_DISTANCE` and deletes the cache dir. Logout is an XPopup confirm with `exit_login`. Logout clears token, user, device lists and returns to Login.

**AccountActivity** (`activity_account`): `modify_password` to ForgetActivity with `isReset`; `delete_user` to WebviewActivity with protocolType 4 and a delete action that calls `user/deleteAccount`.

### 1.11 About: AboutActivity

`activity_about`: `#icon_img` `img_logo`, `#qcy_text` "QCY", `#varsion_text` `about_curversion` "Current version: V%s", `#build_text` "_717", `#new_flag` `ic_red_flag`. Card `#content_layout`: `user_privacy`, `user_sytk`, `#contact_layout` `contact_information` (protocolType 5), `#yijian_text` `about_webstite` with `#webstite_text`. Footer `#beian_textview` (China filing, drop), `#copyright_textview` `about_copyright`.

Site by language: zh `http://www.qcy.com.cn`, ja `http://www.qcyjp.com`, others `https://www.qcy.com/`. `updateCheckAction` is an empty stub in this build.

### 1.12 Feedback and messages

Feedback is shown to zh locales only.

- **QuestionFeedbackActivity** (`activity_question_feedback`): `#feedback_edit` with `/200` counter; rows `question_type`, `malfunctioning_device`, `contact_information` + `#phone_number_edit`; `upload_image_three` grid (max 3); `#commit` `commit`. Uses `public/findQcyUserFeedbackType`, `public/upload`, `public/addQcyUserFeedback`.
- **FeedbackListActivity** (`activity_feedback_list`): device search picker with `#search_edit`.
- **MyFeedbackActivity** (`activity_my_feedback`): paged list. Empty state `#no_feedback_layout` with `no_message_image` and `no_feedback`.
- **FeedbackDetailActivity** (`activity_feedback_detail`): reply card and original feedback card.
- **MineNewsActivity** (`activity_mine_news`): paged message list with `#tv_makeAllRead` `make_all_read`. Excludable.

These need the cloud and a real account to be useful. For a personal rebuild they can go, or be replaced by a mailto.

### 1.13 Excluded from the rebuild

| Area | Items |
|---|---|
| Other watch models | S3/S9/S12 alarm and phone screens, EA, QCWear, JL watch managers, `JLWatchDFUOTAActivity`, `EADial`/`eadial*`, `dial_1_circle`/`dial_2_square` where not UTE |
| Other earbud vendors | Airoha, BES, QCC, RTK, WQ, T5, Acts OTA paths; `controlpan_t11`, `controlpan_default` |
| QR binding | `QRcodeWatch*`, `BindingFromQRActivity`, `#qrcode_iv`, `checkWatchBindTip`, MLKit/camera scan |
| Ads and analytics | `AdvertiseActivity`, `viewStartPage_new`, `advertClickLog/*`, Me banner, `CustomBanner`, Mob analytics |
| Push | MobPush, HMS, MiPush, OPPO, FCM receivers; `public/updateOnoff`; push switches in Settings |
| Social | WeChat, Weibo, Facebook login; `user/auth/*`; ShareSDK; `ShareWebActivity`; `BindPhoneActivity` |
| Discover and shop | `ContentFragment3`, `JPContentFragment`, `TmallShopFragment`, `WebviewActivityShop`, `MoreVideosActivity`, `VideoPlayActivity`, `CommonProblemActivity`, `SceneDescriptionActivity`, `DescriptionActivity`, `HeadPhoneReviewActivity`, `News2LevelListActivity`, `ImageViewFragment` |
| AI | `AiFragment`, tab 5, `getAiCode`, `getModelAiOnOff` |
| Debug | `SDKTestActivity`, `testAction`, `TouchCheckActivity` if vendor-only |
| China-only | ICP filing line, AMap maps |

## 2. Theme tokens and shared components

### Theme tokens

Source: decoded `res/values/*`, usage counted over the 442 layouts reachable from the two-device code paths (`closure.json`). All values are real resource values. The app has no design-token system: colours are mostly literal-named (`color_F1F3F5`), so the semantic groups below are my grouping, the names and values are the app's.

#### Dark mode: not supported in practice

- `AppTheme` parent is `Theme.AppCompat.Light.NoActionBar`, not a DayNight theme. No call to `setDefaultNightMode`, `setForceDarkAllowed`, or `forceDarkAllowed` in `com.qcymall` or app styles.
- `values-night/colors.xml` has only 3 overrides, all for the media notification remote view: `v2_notification_gray2 #cccccc`, `v2_notification_gray3 #666666`, `v2_notification_textblack #ffffff`. `values-night/styles.xml` is library only.
- `color-night/` has only 3 `material_timepicker_*` library files. `mipmap-night-xxhdpi/` holds only `v2ic_notification_*`.
- `BaseActivity.setStatusBarColor()` sets the nav bar black when `uiMode == 33` and white otherwise. That is the only night-aware app code.
- Conclusion: build light only. The dark look on some pages (camera, custom dial, ANC/theme pages with their own art) is per-screen, not a theme.

#### Colours by semantic use

| Role | Token | Value | Layout refs |
|---|---|---|---|
| Primary text | `colorText1`, `v2_textblack` | #000000 | 259, 141 |
| Secondary text | `colorText2` | #606163 | 134 |
| Tertiary text | `colorText3`, `color_b6b6b6` | #b6b6b6 | 66, 12 |
| Muted text | `color_999999`, `v2_gray3` | #999999 | 145, 79 |
| Muted text 2 | `color_666666`, `v2_gray2` | #666666 | 46, 38 |
| Label grey | `color_9F9F9F` | #9f9f9f | 30 |
| Brand-dark text | `mainBlack` | #221815 | 82 |
| Mid text | `colorMainBlack` | #5a5a5a | 29 |
| Dark grey text | `color_3E3E3E` | #3e3e3e | 23 |
| Surface | `white`, `tabBG`, `colorOnPrimary`, `color_primary` | #ffffff | 254, 56, 10, 39 |
| Page bg | `mainBackground` | #f7f7f7 | 58 |
| Page bg (earbuds v2) | `v2_backgroun` | #f7f7fa | 17 |
| Card / section bg | `color_F1F3F5` (also `color_F2F4F5`, `color_sport_detail2_bg`) | #f1f3f5 | 36, 4, 3 |
| Light bg | `color_F7F8FA`, `color_F6F7F9` | #f7f8fa, #f6f7f9 | 7, 4 |
| Primary / accent (Button, switch on) | `colorPrimary`, `colorAccent`, `colorPrimaryDark` -> `v2_mainbtn_bg` | #080808 | 5 |
| Brand highlight | `v2_qcy_yellow`, `color_FFAD00` | #ffad00 | 27, 3 |
| Earbuds accent / selected | `ear_color_blue`, `ear_color_target`, `ear_color_card_selected` | #2879ff | 2 |
| Destructive | `v2_textdelete` | #ff4545 | 3 |
| Error | `color_error_red` | #ff3a31 | 1 |
| Alarm banner | `color_alarm_FC5F5F` on `color_alarm_F6DCDC` | #fc5f5f / #f6dcdc | style `alarm_style` |
| Success green | `color_19BD3C`, `color_64c56a`, `color_51D18D` | #19bd3c, #64c56a, #51d18d | 5, 4, 3 |
| Dividers | `divLine`, `divLine2`, `color_EDEDED`, `dialog_line_ec`, `guide_line`, `tab_shadow_line` | #f6f7fb, #e6e6e6, #ededed, #a0ececec, #faf9f9, #80e4e4ed | 2, 2, 4, 3, 11, - |
| Login | `loginColor` | #4d5966 | 3 |

Earbuds palette (`ear_color_*`, used by `v2ui` cards): `ear_color_background`/`ear_color_black_0`/`ear_color_card2` #f1f6fb, `ear_color_card` #0affffff, `ear_color_card2_press` #a1a6ab, `ear_color_disable` #e3eaf0, `ear_color_divider` #0d10151f, `ear_color_floating_background` #e6ffffff, `ear_color_ripple` #ddeafb, `ear_color_tab_background` #ffffff, `ear_color_white` #ffffff, `ear_color_white_1` #10151f, `ear_color_white_2` #17181a, `ear_color_white_3` #8c17181a, `ear_color_white_4` #4d17181a, `ear_color_white_5` #1917181a. The `_white_N` names are text colours on light cards despite the name (they look like leftovers from a dark palette).

Health and metric colours:

- Watch cards: `color_watch_heart` #ff3a31, `color_watch_walk` #21cf43, `color_watch_calories` #ffa514, `color_watch_duration` #2bc2fe. `color_green` #23cf43.
- Battery: `fullBattery` #34c759, `midBattery` #ecba37, `lowBattery` #f56c7c; `color_battery_60` #3ac67b, `color_battery_30` #ffb217, `color_battery_20` #ff3535.
- Stress: `color_00CCB9_pressure_selected` #00ccb9, `color_1A00CCB9` #1a00ccb9, `color_CBF7F3_pressure` #cbf7f3, `color_F2F8FA_pressure` #f2f8fa.
- Breathe: `color_15DE4F_breathe_selected` #15de4f, `color_1A15DE4F` #1a15de4f.
- Mood: `color_FED466_emotion` #fed466, `color_1FD3D5_emotion` #1fd3d5, `color_4F91F2_emotion` #4f91f2 (30% variants #4d...), `color_1AFED466_emotion` #1afed466, `color_FAF9F5_emotion` #faf9f5.
- Menstrual: `color_FE8FB2_phy1` #fe8fb2, `color_FDD9D1_phy2` #fdd9d1, `color_A0E9DC_phy3` #a0e9dc.
- Blood: `color_FF2D84` #ff2d84, `color_1AFF2D84` #1aff2d84 (array `blood_gradient`).
- Weight-range pairs (`color_N_...` tint, `color_N_selected_...`, used by `shape_weight1_5*` and `HealthV2VM`/`HealthActivity`, weight is outside these two devices unless the card is kept): 1 #2676ed / #1a2676ed, 2 #4dbc17 / #1a4dbc17, 3 #ffaa31 / #1affaa31, 4 #ee5d31 / #1aee5d31. Sport cards: `sport_bg` #0ba78c, `center_sport_bg` #550ba78c, `end_sport_bg` #280ba78c.
- Two-stop gradient arrays in `arrays.xml`: `blood_gradient`, `blood_ox_gradient`, `breathe_gradient`, `peaceful_measure` (#1afed466 to #fed466), `pressure_measure` (#1a00ccb9 to #00ccb9). Goal cards: drawables `gradient_bg_cal`, `gradient_bg_distance`, `gradient_bg_steps`.
- Calendar library defaults `N_*`: `N_todayCheckedColor` #39af81 etc.; `dialog_time_choose` overrides them with `today_checked_background` and white text.
- Dial: `dialFontColor0..11`, colour picker `color_picker0..116` via array `colorPickerList`.
- Weather card: `weather_bg` #a4aaaf.

Literal hex colours most used in layouts: #999999 (34), #000000 (27), #66666666 (14), #333333 (12), #606163 (11), #a0ececec (11), #ffffff (10), #f7f7f6 (8), #50000000 (7).

Excluded as library: `abc_*`, `mtrl_*`, `m3*`, `material_*`, `design_*`, `pickerview_*`, `smssdk_*`, `viewfinder_*`, `x_recycler_*`. `black5..95`, `white5..95` alpha scales exist (`black50` #80000000 etc.); `black75` is `#b000000f`, apparently a typo in the app.

#### Typography

- No custom fonts: no `res/font`, and no `.ttf`/`.otf` in the APK resources or assets. System default, `Typeface.DEFAULT_BOLD` for ring values (`CircleProgressView`). `fontFamily` appears in only 17 layout attributes. Use the system font in Expo.
- All text views get `textDirection` 5 (`TextViewStyle.TextDirection`, `EditTextStyle.Alignment`): RTL locales are honoured, `supportsRtl=true`.
- No TextAppearance tokens for app text. Sizes are set per view.

| Size | Count (incl. `@dimen/sp_N`) | Typical use |
|---|---|---|
| 10sp | 94 | tab labels (`activity_v2_main`), chart axis notes |
| 12sp | 195+56dp | captions, `watch_card_title`, `map_data_msg` |
| 13sp | 71 | secondary |
| 14sp | 202+38dp | body, row subtitles |
| 15sp | 168+35dp | row titles |
| 16sp | 182+24dp | `title_size` (46dp title bar), section titles |
| 18sp | 49+17dp | `watch_card_value` |
| 20sp, 24sp | 8, 15 | large values |
| 28sp | 20 + `weekly_data_value` 15 | hero metrics |

Note the app uses `dp` for text in about 170 places. Treat as the same numeric size.

#### Dimens

The app ships a full ladder of `dp_0..` and `sp_*` aliases (`dp_15` = 15dp), so these are not real tokens. Actual spacing frequency in layouts:

- Horizontal margin: 15dp is dominant (`common_margin` = `dp_15`; 442 literal plus 334 `dp_15`), then 10, 20, 16, 5, 30, 8.
- `title_layout_height` 46dp, `title_size` 16sp, `tab_top_textsize` 12sp, `heart_rate_range_marginstart` 15dp, `exercise_finish_marginstart` 29dp, `background_guide_btn` 12sp.
- Corner radii come from shape names: `shape_white_10` (26 uses), `bg_card_white`, `shape_white_5/12/15/16/20/25`, `bg_card_white_15/16/21/27`, `bg_rect_white_4/12/27/36`, `shape_black_25`, `dialog_height_top_bg`. Exact shapes are in `assets-manifest.json` (`descriptor`). Common card radius: 10 to 16dp.

#### Styles

| Style | Definition |
|---|---|
| `AppTheme` | `Theme.AppCompat.Light.NoActionBar`; colorAccent, colorPrimary, colorPrimaryDark = #080808 |
| `WelcomeContentOverlay` | fullscreen, no title, windowBackground `@drawable/icon_start` (launch image; zh variant in `drawable-zh-xxhdpi`) |
| `TranslucentTheme`, `TransparentTheme`, `TransparentDialog`, `MyDialog` | transparent windows; `MyDialog` for centred dialogs with dim |
| `click_effect` | clickable, foreground `?attr/selectableItemBackground` (39 uses) |
| `back_image_style` | src `@mipmap/v2ic_left`, padding 15dp each side (26 uses) |
| `health_monitoring_title` | max 2 lines, ellipsize end, gravity start/center_vertical |
| `alarm_style` | banner #fc5f5f on #f6dcdc, start icon `icon_alarm_watch`, padding 15dp |
| `menstrual_item_style` | bold, centred, square `@dimen/menstrual_item` |
| `setting_line` | divider with 16dp side margins |
| `VolumeSeekbarStyle`, `BalanceSeekbarStyle`, `AncSeekbarStyle`, `progress_style` | seekbars, maxHeight 49 to 54dp, custom progressDrawable |
| `BottomAnimStyle` | `window_bottom_in/out` slide-up sheet |

#### Status bar

`BaseActivity.setStatusBarColor()`: transparent status bar, layout under it (flags 9984 include light-status). Nav bar white with light icons, black when night `uiMode` is exactly 33. `StatusBarUtils` per-screen overrides: `DeviceMainFragment` light bar on `color_F1F3F5` or white; `DeviceInfoFragment` white; `UserFragment` `colorOnPrimary`; `CustomDialInfoActivity` and `ThemeListActivity` dark mode (light icons on dark art); `ImageViewActivity` fullscreen immersive.

#### Shared components

- Title bar: `layout_title` (#back_img `v2ic_left`, centred #title_tv 16sp, #right_tv, #right_img, height 46dp); newer screens use `view_app_bar` wrapping `com.hjq.bar.TitleBar`.
- Bottom tabs: CheckBoxes in `activity_v2_main` with drawableTop `cb_tabN_selector`, 10sp, text colour `v2_tintcolor_tabbar` (checked `colorText1`, unchecked `v2_gray3` #999999), red dot `v2_flag_red_3`. Background `tab_shadow`.
- Rows: `com.miloyu.mvvmlibs.widget.SettingBar` (14 layouts); `v2ui/view` rows `SingleInfoItemView`, `SingleSwitchItemView`, `SwitchInfoItemView`, `SingleKVItemView`, `ButtonFunctionItemView`, `ModeItemSelectView`; section underline `shape_underline` (30 uses).
- Switch: `switch_custom_track_selector` (on `colorAccent` #080808, off #e9e9eb, 1dp stroke, 20dp radius) and `switch_custom_thumb_selector` (20x20dp, white with 1dp #080808 stroke).
- Buttons: `selector_login_btn`, `selector_btnbg_primary_20`, `v2selector_btnbg_primary_28`, `selector_ota_btn`: black/primary pills.
- Cards: `BLLinearLayout`, `BLConstraintLayout`, `BLTextView` (BackgroundLibrary inline shapes, 66 uses), `RoundLayout`, `ShadowConstraintLayout`.
- Images: `SimpleDraweeView` (Fresco, 81 uses) and `NetWorkImageView`; use `expo-image`. EQ and watchapp icons are `asset:///image/...`.
- Lists: `SmartRefreshLayout` with `ClassicsHeader`/`ClassicsFooter`, custom `refresh_header`.
- Charts: MPAndroidChart `BarChart` (25 layouts), `LineChart` (8); custom `CircleProgressView`, `WatchStepCircleView`, `HeartRateDistributionView`, `MyMarkerView`.
- Pickers: `com.contrarywind.view.WheelView` in `v3ui/weight/*Dialog`; calendar `com.necer.calendar`.
- Dialogs: `DialogUtils` and `DialogUtilsV2` with style `MyDialog`, layouts `dialog_common`, `dialog_message`, `dialog_message_notitle`, `dialog_message_ok`, `dialog_simple`, `dialog_input`, `dialog_button_select`, `dialog_progress`, `dialog_firmware_update`, `dialog_testmode_exit`. `createProtocolDialog` is the terms update dialog, `createPermissionDialog` the permission rationale.
- XPopup (35 files): `new XPopup.Builder(ctx).asCustom(...)`, `asConfirm(...)`, bottom sheets in `v3ui/dialogview` (`BottomConfirmPopup`, `CustomHorPopup`, `DialogColorPicker`, `DialogDeviceColorSelect`, `TopTipPopup`, `PopBubbleTip`).
- Toasts: `manager/ToastManager`: plain, black custom (`view_toast_custom` with `shape_black_toast`), centre, top, white variants.
- Loading: `wait_dialog` (Lottie `raw/progress`), `CustomLoadingDialog`.

### Locales

`supportsRtl=true`. English is the default (`values/strings.xml` is English; `values-en` has 357 overrides that win). 28 locales carry a full app translation, covering about 1,300 of the keys used by code and layouts:

| Locale | App keys translated |
|---|---|
| zh | 1398 |
| ko | 1334 |
| tr | 1317 |
| de | 1314 |
| nl | 1314 |
| in | 1313 |
| fa | 1312 |
| it | 1312 |
| fr | 1311 |
| pl | 1310 |
| zh-rTW | 1310 |
| cs | 1309 |
| ms | 1308 |
| es | 1306 |
| ru | 1303 |
| ja | 1300 |
| sv | 1300 |
| vi | 1300 |
| zh-rHK | 1300 |
| ar | 1299 |
| iw | 1298 |
| th | 1296 |
| el | 1291 |
| bn | 1290 |
| uk | 1290 |
| pt | 1288 |
| zh-rMO | 1275 |
| fil | 1272 |

Library-only (76 folders, 0 to 29 app keys, Android/Material/HMS strings only): `zh-rCN`, `nb`, `hi`, `pt-rBR`, `ur`, `fi`, `sk`, `af`, `am`, `as`, `az`, `b+sr+Latn`, `be`, `bg`, `bs`, `ca`, `da`, `en-rGB`, `es-rUS`, `et`, `eu`, `fr-rCA`, `gl`, `gu`, `hr`, `hu`, `hy`, `is`, `ka`, `kk`, `km`, `kn`, `ky`, `lo`, `lt`, `lv`, `mk`, `ml`, `mn`, `mr`, `my`, `ne`, `or`, `pa`, `pt-rPT`, `ro`, `si`, `sl`, `sq`, `sr`, `sw`, `ta`, `te`, `tl`, `uz`, `zu`, `b+es+419`, `en`, `es-rGT`, `he`, `id`, `ja-rJP`, `ko-rKR`, `ru-rRU`, `en-rAU`, `en-rCA`, `en-rIN`, `en-rXC`, `b+jv+Latn`, `b+my+Qaag`, `bo-rCN`, `mai`, `mi`, `my-rMM`, `my-rZG`, `ug`.

Note `iw` and `in` hold the Hebrew and Indonesian app translations; `he` and `id` are library-only. The `en` folder is listed as library-only because its overrides are almost all library keys.

`strings.en.json` holds 1,631 entries: all app strings plus 24 `array:*` lists. Dropped: library prefixes, and the per-language duplicates `ar_, cn_, cs_, de_, es_, fr_, hi_, hk_, hu_, in_, it_, iw_, ja_, ko_, nl_, pl_, pt_, ro_, ru_, sk_, tr_` (1,890 entries). Those exist alongside `en_*` (89 kept) and the `*_band_language` arrays (only `array:en_band_language` kept). They are a separate per-language set read by the UTE SDK (`com.yc.pedometer.utils.BandLanguageUtil`) for watch-side labels, independent of the Android locale folders, so add them back from `values/strings.xml` and `arrays.xml` if the watch language feature needs them.

## 3. Watch health and sport UI (QCY Active GT, model 47860, "S7")

Paths are relative to `com/qcymall/earphonesetup/` unless they start with `com/`. Layout names are real resource names. `key="text"` is a string resource with its English value.

### S7 capability matrix

`modelId 47860 & 0xF000 = 0xB000 (45056)`, so `WatchUitls.getWatchType()` returns `WatchType.UTE_ACTIONS`. Backend is `UTEWatchManager` plus `ute2/UTE2DataTool`.

| Feature | S7 value | Source | UI effect |
|---|---|---|---|
| Blood pressure | false | `UTEWatchManager.isSupportBloodPressureFunction` | BP sync skipped; screens below are not part of the S7 build. Note the card list is server-driven, see "Unknowns" |
| Breathing rate | false | `UTEWatchManager.isSupportBreathRate`, `isSupportBreathe` | Breathe screens excluded |
| Mood | not supported | `QCYWatchManager.nonSupportMood` includes `isS7` | Mood screens excluded; `SettingHealthMonitorActivity` hides the mood wording |
| Pressure/stress | true, automatic only | `isSupportMoodPressure` true; `isSupportMoodPressureTest` false for S7 | Stress screens exist; no manual measure button |
| SpO2 | true, automatic only | `isSupportOxygen` true; `isSupportOxygenTest` false for S7 | SpO2 screens exist; no manual test button |
| Oxygen switch / time window | switch yes, time no | `isSupportOxygenSwitch` yes; `isSupportOxygenTime` no | Settings (fork B) |
| Pressure switch / time window | switch yes, time no | `isSupportMoodPressureSwitch` yes; `isSupportMoodPressureTime` no | Settings |
| HR switch / time window | switch yes, time no | `isSupportHeartRateSwitch` true, `isSupportHeartRateTime` false | Settings |
| HR alert, min-HR alert | yes | `isSupportHeartRateAlert`, `UTEWatchManager.isSupportAlertMinHeart` | Settings |
| REM display | false | `UTE2DataTool.checkSleepData` always `setSupportRem(false)` | REM legend/row hidden even though `remTime` is accumulated |
| Exercise screen | `Exercise2Activity` | `SportManager.useExerciseActivity` excludes S7 | `ExerciseActivity` not used |
| Sport detail | `SportDetailActivity` | `SportAdapter.startSportDetailActivity` (`SportDetail2Activity` is S9 only) | No map on detail |
| Sport HR zones | "Huawei" model, 5 zones | `isHuaweiHeartRateStatus` true; `isSportHeartRateAnalysisMins` false | `HeartRateDistributionView.updateHeartRateHuawei` |
| Multi sport | true, not 110-mode | `isSupportMultipleSports` true, `isSupport110SportsModes` false | |
| Today weather forecast flag | false | `isSupportTodayWeatherForecast` is S3/S5 only | `WeatherActivity` branch |
| Up-to-standard / target remind | false | `isSupportUpToStandard` is S4/S12 only | `UpToStandardActivity` not reachable |
| Today sport add-ons | always 0 | `UTEWatchManager.querySportsStepCountToday` etc return 0 | Totals on home equal the watch daily totals; workouts are not added |

### Home structure

Bottom-tab level is the parent's section. Inside the device tab, a watch is shown by `v3ui/fragment/WatchInfoFragment` (`fragment_watch_info`). `WatchEarphoneInfoFragment` is the dual-device variant.

`WatchStatusV2Fragment`/`WatchStatusV2VM` exist but nothing instantiates them (no `new WatchStatusV2Fragment`). `WatchStatusFragment` is the live implementation. Treat V2 as dead code.

#### WatchInfoFragment

Top to bottom:
1. `title_layout`: `battery_view_left` (`WatchRoundBattartView`), `back_image2` (`v2ic_left`, hidden unless dual-device), `weather_iv` (`weather100` placeholder), three top tabs, `add_image1` (`icon_main_add`), `battery_view_right`.
2. Top tabs (`CheckedTextView`, selected = bold, black underline `bg_rect_black_2`): `data_tab_text` tab_data="Data", `exercise_tab_text` tab_exercise="Workout", `setting_tab_text` tab_settings="Settings".
3. `layout_bluetooth_tip`: `device_disconnected_tv` device_ble_disconnected ("Device is not connected, please cli..."), `location_toolview` toolview_scandevice="Please permit searching device to connect", `bluetooth_tv` main_openbluetooth_tip="Dear, please turn on Bluetooth before use".
4. `watch_viewpager` (`ViewPager`, offscreen 3): `WatchStatusFragment`, `WatchExercise2Fragment`, `WatchSetting2Fragment`.

Behaviour:
- `onlyWatchFlag` true: show `add_image1`, `weather_iv`; hide batteries and back. False: show back and right battery.
- Scrolling the data list posts `EVENT_SHOW_WEATHER`; at first item show weather icon, past it show left battery instead (`showWeather`).
- First time the Settings page opens, `SettingBackgroundGuideActivity` launches once (`SPKEY_WATCHSETTING_SECOND`).
- `add_image1` opens `ScanAllDeviceActivity`. `weather_iv` opens `WeatherActivity`. Battery opens `WatchInfoActivity`.
- `device_disconnected_tv` tap reconnects with progress. `location_toolview` requests BLE scan permission. `bluetooth_tv` opens the Bluetooth enable flow.
- No network: toast please_check_network_settings.
- Back: if an earbud exists, post `EVENT_GO_WATCH_EARPHONE_PAGE`, otherwise finish.

#### WatchStatusFragment (Data tab)

`fragment_watch_status`: `WatchCardRecyclerView #sportRv` and hidden `WatchUpdateDialog #watch_update_dialog_view` (sync/update overlay).

`WatchCardRecyclerView` (`view_watch_card`): `SmartRefreshLayout #swipeLayout` with `CustomRefreshHeader`, `RecyclerView #watch_card_recylerview`, 6dp vertical spacing. Items from `WatchCardAdapter`:

| Type | Layout | Content |
|---|---|---|
| 1 `CARD_BATTARY` | `item_watch_card_battary` → `WatchBatteryStatusView` / `view_watch_status` | Status card |
| 2 `CARD_TODAY_DATA` | `item_watch_card_todaydata` → `TodaySEventView` / `view_today_event` | Hidden when `hideTodaySEventView(true)` |
| 3 `CARD_WATCH_DATA` | `item_watch_card_watchdata` → `WatchDataView` / `view_watch_data` | Health cards |

`hideTodaySEventView(onlyWatch)`: `hide = !onlyWatch`, except forced false when no earbud is current. So today's activity card shows on the watch-only home; in dual-device mode the card is not shown here.

Status card (`view_watch_status`):
- `tip_tv`: refresh_prompt="Last sync time:" + `yyyy-MM-dd HH:mm:ss` (`SPKEY_REFRESH_TIME`, fallback now). 12sp `color_999999`.
- `layout_watch` white card r12: `device_iv` (server image URL), `name_tv` 15sp black.
- `layout_status`: `status_iv` (`icon_status_offline2`), `progress_connecting`, `status_tv` 12sp.
- `watch_battery_layout` hidden until connected: `battery_view`, `battery_text` "N%".
- Tap `layout_watch` posts `EVENT_GO_WATCH_SETTING` (jumps to the Settings tab). Tap `layout_status` posts `EVENT_WATCH_RECONNECT`. `setting_iv` (`more_right_leftpadding`) is only an affordance.
- States: BT off or disconnected = status_reconnect="Reconnection", `color_watch_calories` #ffa514, offline icon. Connecting = status_connecting="Connecting", #e0e0e0, spinner. Connected with battery > 0 = battery layout. Connected with battery 0 still shows the status layout.

Today card (`view_today_event`, white r12): title todaySEvent="Today’s Activities"; three rows `layout_steps` (`icon_watch_walk3`, `walk_tv`, `walk_task_tv` "/8000 Step"), `layout_calories` (`icon_watch_kalories3`, `calories_tv`, "/300 kcal"), `layout_distance` (`icon_watch_distance3`, `distance_tv`, "/1.0 km"); `WatchStepSemCircleView #watch_step_semview` three concentric semicircle progress arcs (steps, kcal, distance; arcs from -180 sweep to 180). Tap opens `StepsInfoActivity`.

Health cards: `WatchDataView.updateData(list)`. Cards come from the server list (`findUserWactchHome?modelId=`), filtered by `status==1`, de-duplicated by `code`, sorted by `sortPage`, and only codes in `{1,2,3,4,5,6,7,9,10,11}` render. Footer `item_manage_card` (`manage_tv` manage="manage") opens `ManageWatchCardActivity`.

| Code | Layout | Default title | Value colour | Period caption | Trend chart | Empty | Tap |
|---|---|---|---|---|---|---|---|
| 1 BP | `item_watch_blood_pre` | | | | | not S7 | `BloodPressureActivity` |
| 2 SpO2 | `item_watch_blood` | blood_oxygen="SpO2" | #ffa42e | last_4_hours | LineChart #ffa42e | `empty_data_ox_layout` + `icon_data_blood_oxygen` | `BloodOxActivity` |
| 3 Sleep | `item_watch_sleep` | sleep_analysis="Sleep Analysis" | #3737f5 | last_7_days | stacked BarChart | `empty_data_sleep_layout` + `icon_data_sleep`, weekday letters | `SleepActivity` |
| 4 Steps | `item_watch_walk` | walk_count="Step counting" | #51d18d | last_7_days | BarChart | `step_empty_layout` + `icon_data_walk` | `StepCountActivity` |
| 5 Weight | `item_watch_weight` | weight="Weight" | #37c4bc | last_4_months | BarChart #37c4bc | `weight_empty_layout` | `WeightCardActivity` |
| 6 HR | `item_watch_heartrate` | heart_rate="Heart Rate" | #ff3a31 | last_4_hours | LineChart #ff3a31 | `empty_data_layout` + `icon_data_heart_rate` | `HeartRateActivity` |
| 7 Stress | `item_watch_pressure` | server name | server | last_7_days | BarChart | `pressure_empty_layout2` | `PressureActivity` |
| 9 Mood | `item_watch_mood` | | | | | not S7 | `MoodActivity` |
| 10 Period | `item_watch_phy` | server name | | | `MenstrualWeekView` next 5 days | `record_tv` ToRecord="Go and record" | see menstrual |
| 11 Breathe | `item_watch_breathe` | | | | | not S7 | `BreatheActivity` |

Card anatomy: `bl_layout` (r16, solid `backColor` from server), `name_iv` (server icon URL via Glide), `name_title_tv` (name + "(unit)"), `value_tv` (colour from server `color`), `time_tv` 12sp, `next_iv`, `time_period_tv`, chart area. Empty value or "0" shows "--" with no time. Sleep card shows `hour_value`/`minutes_value`; total ≤ 180 min shows "--".

Value sources: `updateDataFromDevice` (local) then `updateDataFromServer`. The trend charts need `WatchHomeData` from `getWatchHomePageUserLog`. Time label: `HH:mm` if today, else `yyyy-MM-dd HH:mm`.

Card chart config (`WatchDataAdapter`): x window of last 5h in minutes (`end=(hour+1)*60`, `start=end-300`; before 05:00 use 0..300), 6 x labels, HR y `min-20..max+20`, SpO2 y `min-10..max+10`; bars width 0.15, 7 days or 4 months. Transparent background (`dialogN`), no grid.

Pull to refresh: requires connected (`enableRefresh`), runs local re-read + `syncAllWatchData` + weather, auto-finishes after 10s or on `getWatchHomePageUserLog` response.

Live updates: EventBus 1006 (sync finished), 1014, 1009 (real-time rate), 1031 (reconnect), date/time change broadcast calls `updateDateTime`.

#### ManageWatchCardActivity

`activity_manage_watch_card`: `title_bar` (`back_iv` `v2ic_left`, card_management="Card Management"), `used_recylerview` (drag handle, `delete_iv`), `unused_recylerview` (`add_iv`). Layouts `item_card_used`, `item_card_unused`.
- Reorder by drag (row flashes rgb(245,245,245) 300ms); `sortPage = index+1`.
- Delete: `status=0`, move to unused. Add: `status=1`, `sortPage=used.size+1`. 500ms debounce.
- Every change posts all cards to `addUserWactchHome`. Back posts `EVENT_UPDATE_WATCH_CARD`.
- Rebuild: replace with a local list and persist locally.

#### HealthV2Activity (from Mine tab)

`activity_health_v2`: `layout_title` with title health, `recycler_view` of `item_health` (`health_name` 16sp, `health_value` 12sp no_data_for_the_past_seven_days="No data over the past 7 days"), divider `divider_alarm`. Rows from all server cards sorted by `sortPage`, only codes 1,2,3,5,6,7,9 (steps/period excluded by `HealthV2VM.initHealthData`; note `case 10` exists in the click switch but no row is built). Values: SpO2 "%", sleep "Hh Mm" only if within last 6 days and > 180 min, weight row shows BMI category with colour, HR bpm, stress number. `HealthActivity` is the older equivalent and nothing in the scanned navigation launches it; use V2.

### Shared structure of a health detail screen

Used by heart rate, sleep, steps, SpO2 and stress.

- Activity: `title_bar` (`back_img`, `title_tv`, `right_img` `heart_rate_explain`), `TabLayout #tab_layout` (daily, weekly, monthly; item `tab_item`), `ViewPager2 #view_pager` with swipe disabled. Title comes from extra `activityTitle`.
- `right_img` opens `HealthExplainDialog` (`fragment_health_explain`: `title`, WebView `content`, `close_image_view`), bottom sheet style, content from `userWatch/getWatchFAQ?type=` (6 HR, 3 sleep, 4 steps, 2 SpO2, 7 stress). Text is server HTML; no bundled copy. Rebuild needs its own text or offline omission.
- Tab: `time_layout` (`calender_table` icon, horizontal `calender_recycler`). Tap the icon for `TimeDialog` (`setSelectTimeType(2)`), which recentres the range.
  - Daily: 14 days ending today (`TimeUtils.get14Date`), adapter `CalenderDailyAdapter`, last selected.
  - Weekly: 8 Sunday-to-Saturday weeks (`get8Week`), `CalenderWeekAdapter`.
  - Monthly: 12 months (`get12Month`), `CalenderMonthAdapter`.
- Below: large value area, `no_data_tv` no_data="No data", chart, `empty_image` (`line_chart_empty`, `bar_chart_empty`, `sleep_chart_empty`) with breathing alpha animation 0.2↔1 (3000 ms) during load, `WaveView #wave_view` draggable scrubber under the chart. `select_time` shows the scrubbed time/date.
- `report_statement` footer: "Statement: All data or results are for reference only and do not use them as a formal basis for medical causes or health conditions".
- Year period: none. Only day, week, month exist.

Chart library: MPAndroidChart. `BaseChartFragment.initChartBase`: white background, touch and drag on, no zoom/pinch, no legend, x axis disabled, left axis disabled, right axis labels #999999, axis line #eaeef0. Line: HORIZONTAL_BEZIER, intensity 0.1, width 1.8, filled with drawable (alpha 18), no circles, 500ms X animation. Bar: no values, 500ms Y animation, highlight alpha 255.

### Heart rate

`heart_rate/HeartRateActivity`, `DailyFragment` (`fragment_daily`), `WeeklyFragment` (`fragment_weekly`), `MonthlyFragment` (`fragment_monthly`).

Daily, top to bottom: calendar strip; `select_time`; `data` 48sp + `unit` bpm + `warn_image`; `state` 14sp; `chart`; `wave_view`; `layout_rate` (`layout_heartrate_avg`: `rate_avg_tv` + average_heart_rate_day, `rate_minmax_tv` "min~max" + heart_rate_range_day); `layout_heart_rate_interval` white card (`icon_watch_heartrate`, heart_rate_interval="Heart rate interval", `summary_recycler2` with six progress rows); statement.

Interaction: dragging `wave_view` highlights a point; `data` updates; `warn_image` is `warn_high` above 120, `warn_low` below 60. `state` text by value: < 97 rest_state, 98–117 decompressed_state, 118–136 fat_burning_state, 137–156 cardiopulmonary_state, 157–175 anaerobic_state, > 175 limit_state.

Interval rows and colours: rest_explain #1fd3d5, decompressed_explain #4f91f2, fat_burning_explain #fed466, cardiopulmonary_explain #fa7934, anaerobic_explain #e13a41, limit_explain #84060c. Percent from `status`.

Data: `getWatchData(2,yyyyMMdd,yyyyMMdd)`. Today reads local DB; other days use `userWatch` server log. Empty sets "--", hides `select_time`, shows `no_data_tv`.

Weekly/monthly: range bars: floating bar low..high per day (`BarEntry(i,[low, high-low])`, low transparent via white), bar #edd1d6, highlight #ff3a31. Data `getWatchData(2,start,end)`, uses each day's `lowestRate`/`highestRate`.

### Sleep

`sleep/SleepActivity`, `SleepDailyFragment` (`fragment_sleep_daily`), `SleepWeeklyFragment` (`fragment_sleep_week`), `SleepMonthlyFragment` (`fragment_sleep_month`).

Daily:
1. Calendar strip.
2. `layout_select_time` (`start_data`-`end_data` of the selected stage), `detail_layout` duration of the selected stage with stage label (`dream`).
3. `chart` LineChart: stage bands. x in minutes (-240..1200, then trimmed to `dayStartTime..dayEndTime`), y levels deep 0.2, light 0.5 (0.4 when REM is supported), REM 0.6, awake 0.8, vertical connectors drawn with dotted #e2e2e2. Colours: deep #8356fc, light #4d83d9, REM #5ad5f4, awake #e87268.
4. Legend `layout_view_tip`: dream="Dream" (deep), restful="Light sleep", `layout_eye_movement` (REM, hidden for S7), awake="Awake".
5. `layout_sleep` (`layout_sleep_avg`): sleep_today "h min" and sleep_interval start-end.
6. `layout_interval` card: `layout_analysis_title` + `analysis_recycler` with stage rows: dream + duration + %, restful, awake (`setSleepDailyListV2`).
7. `layout_snooze` hidden unless naps: `icon_watch_snooze`, sleep_snooze="Sporadic naps", `snooze_recycler` (`SnoozeAdapter`).

Weekly/monthly: stacked BarChart (deep, light, [REM], awake); idle colour #f1f3f5, highlighted segment colours as above, bar 0.3 wide, right axis labels hidden (white). Average limit line dashed #eaeef0 with "Xh Ym" label (`setLimitLine`). `layout_sleep_avg_week`: average + `star_bar` (`StarBar`, sleep_star_rating, from server `starlevel`). `sleep_analyze_recycler_view` rows: average duration, deep %, light %, [REM], awake %, sleep time, wake time, each with a reference string and low/normal/high chip (status 0 `#2676ed` low_value, 1 `#2cbd18` normal_value, 2 `v2_qcy_yellow` high_value). Row tap opens `HealthWebActivity`.

`HealthWebActivity`: `activity_health_web`, title + WebView; loads `userWatch/getWatchFAQ?type=3` JSON (title + content). Server content only.

Data: `getWatchData(4,...)`. No local path, including today: the original reads sleep from the server after upload. S7 rebuild must read the local table instead.

### Steps

`step_count/StepCountActivity`, `StepDailyFragment`, `StepWeeklyFragment`, `StepMonthlyFragment`.

Daily layout `fragment_step_daily`: calendar; `select_time`; `detail_layout` three columns (`step_data` steps, `distance_data` + `step_unit`, `cal_data` kcal); chart; `wave_view`; `summary_recycler` (total_steps, total_distance, consume); statement.

- Daily: BarChart x -0.5..24.5 (hours), bar #b9f1d3, highlight #51d18d, width 0.3, from `activitys.stepOneHourArrayInfo`. Label `getTimeStringByScaleHour`.
- Weekly: 7 bars of `step`, width 0.15. Monthly: per-day bars, width 0.3.
- Scrubbing updates three columns. Imperial uses `getImperialValue(km,2)`.
- Data: `getWatchData(5,...)`, server only in the original.

#### StepsInfoActivity (Activity detail)

From the today card. `activity_stepsinfo`: `title_bar` (`back_img`, activity="Activity", `right_img` `icon_target` → `WatchTodayTargetActivity`, `calendar_img` → `Time2Dialog`); `week_radiogroup` Sun..Sat `selector_radio_week`; `WatchStepCircleView #step_circle_view` (three full rings: steps, kcal, distance); `sports_info_layout` rows walk/calories/map_duration each value "/target"; card my_exercise="My exercise": `mysport_layout` times + minutes, two `SportDetailItemView` latest sessions, `more_detail_btn` more="More" → `SportActivity`; `exercise_now_btn` exercise_now="Exercise now".

Calls `checkTodayGoal` which shows `dialog_today_goal` (`gradient_bg_steps`, `icon_goal_steps`, congratulations, today_goal_reached, `btn_ok` like_yourself) once per goal.

#### WatchTodayTargetActivity

`activity_watchsetting_today_target`, title watchsetting_today_target. Rows open `CommonIntevalChooseDialog`:
- Walk: 1000..50000 step 1000.
- Consume: 100..3000 step 100.
- Distance: 1..42 step 1 (km or mi by unit).
Saves to the watch bean, `updateWatchInfo`, and `sendTodayTargetCommand(4|3|5, value, 1)`.

Defaults: steps 8000, kcal 300, distance 1.0 km.

### SpO2

`blood_ox/BloodOxActivity`, `BloodOxDailyFragment`, `BloodOxWeeklyFragment`, `BloodOxMonthlyFragment`.

Daily (`fragment_blood_ox_daily`): calendar; `select_time`; `data` 48sp + "%"; chart; `wave_view`; `summary_recycler` avg/min/max; statement; `start_blood_ox` card hidden on S7.

- Daily LineChart x 0..1440 minutes, y 74..100, granularity 5, #ffa42e, fill `blood_ox_fill`, marker `blood_ox_costom_marker`.
- Weekly/monthly: BarChart of `avgBloodOxygen`, #e5dcd0, highlight #ffa42e, y 74..100.
- Not supported state: `isSupportOxygenFunction` false branch unused on S7.

`BloodOxTestActivity`, `measure2/BloodOxMeasureActivity`, `BloodOxRecordActivity` are unreachable on S7.

### Stress

`pressure/PressureActivity`, `PressureDailyFragment`, `PressureWeeklyFragment`, `PressureMonthlyFragment`.

Daily (`fragment_pressure_daily`): calendar; `select_time`; `data_tv` 28sp; chart; `wave_view`; `layout_pressure_avg` avg/min/max; `layout_pressure_interval` four-band analysis; statement; `mood_view` measure card hidden on S7.

Bands: txt_relaxed (1~29) #4f91f2, txt_mild (30~59) #1fd3d5, txt_medium (60~79) #fed466, txt_severe (80~100) #fa7934.

- Daily LineChart x 0..1440, #00ccb9, fill `fill_shape_pressure`, marker `costom_marker_pressure`.
- Weekly/monthly floating range bars `[min, max-min]`, #cbf7f3, highlight #00ccb9, widths 0.15 and 0.3.

`measure2/PressureMeasureActivity`, `MoodPressureRecordActivity` unreachable on S7.

### Not reachable on S7

| Screen | Reason |
|---|---|
| `blood_pressure/*`, `BloodPressMeasureActivity`, `BloodPressRecordActivity` | BP unsupported; `BloodPressureDailyFragment` also guards |
| `respiratory/*`, `BreatheMeasureActivity`, `BreatheRecordActivity` | Breath unsupported |
| `emotion/*`, `PeacefulMeasureActivity` | `nonSupportMood` |
| `ExerciseActivity` | `useExerciseActivity` false |
| `SportDetail2Activity`, `MapGoogleFragment` | S9 only |
| `TrackGoogleActivity`, `TrackGoogleFragment` | No launcher in the code base; not reachable on any device. `layout_trackmap_*`, `fragment_track_googlemap`, `fragment_gaodemap`, `fragment_googlemap` are unused for S7 |
| `TargetRemindActivity` (`act_target_remind`, Chinese hardcoded text) | No launcher found |
| `UpToStandardActivity` | S4/S12 only |

### Sport

#### Workout tab: WatchExercise2Fragment

`frag_watch_exercise`, VM `WatchExercise2VM`.

1. `sport_type_layout`: horizontal `sport_rv` of user sports (`item_sport_type`, pill), `all_sport_iv` (`icon_sport_more`) → `SportsGroupActivity`.
2. `sport_bg_layout`: `sport_bg_image` (server `backIcon`), `layout_sport_data` (`sport_value_tv` total distance + unit, total_exercise="Total exercise", `next_iv`) → `SportActivity`.
3. `layout_start`: `iv_goal` (`icon_map_goal`) → `SportGoalActivity`; black circle `start_image` (server `whiteIcon`) start; `iv_settings` (`icon_map_settings`) → `SportSettingActivity`.
4. Hidden `WatchUpdateDialog`.

Start rules (`startSports`, 2s debounce):
- Battery ≤ 12: `LowBatteryDialog`.
- GPS sport (types 1, 2, 8, 35, 36 on UTE_ACTIONS): location permission with txt_location_tip first.
- `SportManager.startSport`: requires connected, else function_needs_connected_watch toast. `getSportSwitchStatus()==0` else please_end_your_watch_first. `sportTestCommand(true,type,1)`: result -2 toast device_sync_data; 0 launches `Exercise2Activity`.

Sport list: `watchSportType/groupingList?model=` returns `SportsGroupVO{usersports, defSports}`. Images are server URLs. No bundled list exists for S7. `UTE2WorkoutType` has the numeric type table (211+ entries) for a local list.

#### SportsGroupActivity

`act_sports_group`: title txt_all_sports="All sports", `tv_complete` txt_complete, `image_close`. Collapsing `ll_user`: txt_my_sports, txt_long_edit="Keep touching to edit", `rv_user_sports`. `TabLayout` groups, `rv_def_sports` grouped list. Long-press to edit, add/remove, drag, Complete posts `watchSportType/addUserSports`. Tapping a sport starts it via the same `startSport` and closes.

#### SportGoalActivity

`activity_sport_goal`: `title_bar` goal_setting + `save_tv`; segments `layout_distance`, `layout_duration`, `layout_calories`; `layout_value` big value; `et_layout_value` custom input hidden; `layout_custom` watch_dial_custom="Custom"; `tv_custom_tip`; three `MyWheelView`.
- Distance wheel 1.00..20.00 + 42.00 km.
- Duration wheel 10,20,30,40,50,60,90,120,150,180,210,240 min.
- Calories 50..1050 step 50.
- Custom: distance 0.2..999.99 (distance_tip); duration 120..86400 s (duration_tip says 2-1440 min); kcal 100..5000 (calories_tip).
Saved via `SportManager.updateGoal(typeIndex+1, m, s, kcal)`. Default on first read: type 3 (kcal), 1000 m, 1800 s, 100 kcal.

#### SportSettingActivity

`activity_sport_setting`: only `voice_broadcast_layout` is visible: voice_broadcast switch (`SPKEY_VOICE_BROADCAST`). All other rows are gone by default.

#### Exercise2Activity (live workout)

`activity_exercise2`, VM `Exercise2VM`, portrait.

1. `layout_count_timer` full-screen countdown `tv_number_anim` 80sp, plays `sport_go` if voice on.
2. `title_layout`: `exercise_name_tv`.
3. `value_top_tv` 64sp + `valut_top_unit_tv`: goal metric (kcal default).
4. `value_bottom_tv` 24sp secondary.
5. `goal_progress`, goal label, `goal_value_tv`, `goal_percent_tv`.
6. `data_rv` grid of `item_sport_data`: HR, then per-sport items.
7. `exercise_bottom` (`layout_exercise_bottom`): `settings_iv`, `MyCircleProgress #pauseStopProgress` tap pause/resume, long-press end, `map_long_press_end`; `voice_iv` hidden here.

Items: HR always; distance/pace if `showDistanceUTEActions` {1,2,8,21,26,27,35,36}; steps if `showStepsUTEActions` {1,8,21,31,26,27,35,36}; count if {3,41,141}. Speed: never on UTE_ACTIONS.

Timing: app ticks seconds (`Flowable.interval(1s)`), sends `controlMultipleSportsModes(SportsModesControlInfo(44,duration,...))`. Status codes 44 sync, 22 pause, 33 resume. Sport modes 1 and 9 (`needDistanceSpeedPace`) also send app-calculated distance, kcal, pace. HR samples stored at most every 10s when non-zero.

Watch-initiated pause/stop arrive via `onControlSportsModes`.

End: `getNoSaveDataFlag` true shows too_little_exercise_data_to_save, ends without saving. Otherwise dialog end_the_movement, then `sportTestCommand(false,...)` and `SportFinishActivity`.

Goal reached plays `sport_reach_goal` once. Raw audio: `sport_go`, `sport_finish`, `sport_pause`, `sport_restart`, `sport_reach_goal`.

Phone GPS: for S7 the location permission is requested for GPS sports, but `TrackGoogleActivity` is dead. Whether the phone streams location to the watch is for the BLE doc to confirm; UI shows no map.

#### SportFinishActivity

`activity_sport_finish`: `title_bar` exercise_results; `tv_tip` geat_job + user name; `tv_tip2` achieved_goal with percent; consume + `tv_calories` 55sp + kcal; `data_rv` grid 2 cols (duration, distance, pace, steps, count); heart rate section with `heart_rate_avg_tv`; `HeartRateDistributionView`. `share_iv` gone.

Initially filled from live data, then `syncLastSport` after 3000 ms on S7 (`DeviceBusyLockUtils.HONEY_CMD_TIMEOUT`; other models 1000 ms), and event 1111 replaces with watch record.

#### SportActivity (records)

`activity_sport`: `title_bar` my_sport; `top_layout` `date_layout` (DateDialog) + `sport_type_layout` (all_activities) → `AllSportActivity`; `SmartRefreshLayout` `sport_recycler` grouped by month (`item_sport_total` month header: month, kcal, duration, times, distance; `item_sport_month` date; `item_sport_detail` row: icon, type, kcal, time, duration, count, speed, distance); sticky `total_layout`; `no_data_layout` `no_record`/no_record="No records". Load more previous month. Data `getWatchSportData(mode,start,end,0,30)` server only (`runWatch/findSportsModesInfos`). Tap → `SportDetailActivity`.

`AllSportActivity`: `activity_all_sport` full-height list of types with `close_iv`, returns `sportTypeIndex`.

#### SportDetailActivity

`activity_sport_detail`: title = sport name, consume + kcal 55sp, `data_rv` grid (duration, steps, distance, pace, count), heart section with `heart_rate_avg_tv`, `HeartRateDistributionView`. Zone section hidden when `bleAllRate` is empty; heart title also hidden if avg 0. No GPS map on S7.

### Goals

Only three surfaces apply: today goals (`WatchTodayTargetActivity`), per-workout goal (`SportGoalActivity`), and the today-goal congratulation dialog.

### Menstrual cycle

`physiologicalCycle/*`, `MenstrualVM`. Card tap: no data → `PhyGuideActivity`; else `PhysiologicalDailyActivity` (`showPhyCalendar()` always true, so `PhyEditActivity` is via settings).

`PhyGuideActivity` (`activity_phy_guide`): title physiological_period_setting; physiological_you_haven_t_recorded prompt; three labelled rows: `mlength_layout` (`MenstrualLengthDialog`, 3..8 days), `phy_length_layout` (`PhyLengthDialog`, 24..40 days), `last_menstrual_time_layout` (`TimePickerUtil.showPhyTimePicker`); `finish_btn` common_finish. Validation toast `<field> + not_...`. Finish calls `setPhysiologicalPeriod(true,...)` then opens the calendar.

`PhysiologicalDailyActivity` (`activity_physiological_daily`): title + right `v2_deviceinfo_setting` → `PhyEditActivity`. Card: `time_title_layout` (`left_image`, `time_choose`, `right_image`), `CalendarView` (haibin calendarview) with scheme dots, legend `layout_view_tip` physiological_period #fe8fb2, physiological_forecast #fdd9d1, physiological_ovulation #a0e9dc. `editm_layout` and `today_layout` gone.

`PhyEditActivity` (`activity_phy_edit`): title; physiological_setting; rows period length, cycle length, last period; physiological_reminder_settings + `device_reminder_switch`. Each change writes immediately to the watch.

Dashboard card 10: horizontal `MenstrualWeekView` of 6 days and today's phase in `value_tv`.

### Weather

`WeatherActivity`, `activity_weather` on `icon_weather_bg`: `title_bar` (`back_iv`, `title_textview`, hidden `right_iv`); `local_tv` city; `today_temp_tv` 80sp; `weather_iv` `weather<icon>` drawable; `todayweather_tv`; highest_temperature/`max_temp_value_tv`, lowest_temperature/`min_temp_value_tv`; `weather_forecast_rv` of `item_weather_forcast` (date, icon, text, low - high). Debug `today_test_tv`, `weather_test_tv` hidden.

Data from `QCYWatchManager.getWeatherBean`, or fetched with location permission. Fields follow QWeather (HeFeng) shape; icons are `weather100`-style drawables keyed by the QWeather icon code. Temperature via `getTempString`. Missing weather: progress, then no data.

Cache: UI refresh 30 min. Location via `Location2Manager`, reverse geocoder for city, API `getWeatherInfo(lon,lat,source)`.

### Weight

`WeightCardActivity`, `activity_weight_card`, translucent: `title_bar`, `save_iv`; wheels `wheelview_weight1` 20..200, `wheelview_weight2` decimals .0–.9 (`R.array.weight_decimal`), `wheelview_weight_unit` kilogram/pound; BMI card (`weight_title` your_bmi, `weight_tv`, `weight_msg_tv`, four segments `selector_weight1..4`).

Save: local user + `HTTPApi.updateUserWeight`, then `EVENT` refresh. BMI thresholds in local-data.md.

### Chart table

| Screen | Day | Week | Month | Year |
|---|---|---|---|---|
| HR | Line, x 0..144 (time/10), #ff3a31, fill `fill_shape`, marker `costom_marker` | Floating range bar 0.15, #edd1d6/#ff3a31 | Same 0.3 | none |
| Sleep | Multi-dataset line as stage blocks, #8356fc/#4d83d9/#e87268 | Stacked bar 0.3, idle #f1f3f5, avg limit line | Same | none |
| Steps | Bar 0.3 by hour x -0.5..24.5, #b9f1d3/#51d18d | Bar 0.15 | Bar 0.3 | none |
| SpO2 | Line x 0..1440, y 74..100, #ffa42e | Bar 0.15 avg, #e5dcd0/#ffa42e | Bar 0.3 | none |
| Stress | Line x 0..1440, #00ccb9 | Floating range 0.15, #cbf7f3/#00ccb9 | 0.3 | none |
| Dashboard | HR, SpO2 last 5h line; steps, sleep, stress 7-day bars; weight 4-month bars | | | |
| Period | Month calendar with scheme colours | | | |
| Sport | `HeartRateDistributionView` five-zone progress bars (not MPAndroidChart) | | | |

`initPieChart`/`setPieDate` in `BaseChartFragment` exist (hole 70, colours #8356fc, #f7d45c, #f75978) but are not called by S7 flows I traced.

### Unknowns

- The actual card list returned by `findUserWactchHome?modelId=47860` (no network requests made). If the server still returned code 1/9/11, the app would render them. Rebuild with codes 2,3,4,5,6,7,10.
- Whether S7 firmware reports REM: `UTE2DataTool` handles sleepType 4, but `supportRem` is always false so the UI hides it.

## 4. Watch settings UI (QCY Active GT, model 47860 "S7")

Paths below are relative to `com/qcymall/earphonesetup/`. `QWM` = `v3ui/mamager/QCYWatchManager`. String keys are real resource names; quoted text is the English default (`res/values/strings.xml`).

### S7 identity and backend selection

- `modelId` 47860 = 0xBAF4. `modelId & 0xF000` = 0xB000 = 45056 selects `UTEWatchManager` (`QCYWatchManager.loadWatchListSQL`, lines 541-551). `QWM.isS7()` is `modelId == 47860` (line 6187).
- Other families by the same mask: 32768 UTEPed, 36864 EA, 40960 JL, 49152 QcWear. None apply.
- More-settings row list comes from `WatchSettingInfoManager.getManagerInstance()`, which returns `UTEWatchSettingInfoManager` for S7.

#### Capability table for S7

Evaluated from `UTEWatchManager` overrides and the `QWM.isS7()` branches. Use this to drive the rebuilt UI; there is no need to keep the checks.

| Capability | S7 | Effect |
| --- | --- | --- |
| `isSupportBloodPressureFunction` | false | No blood pressure anywhere |
| `isSupportBreathe` / `isSupportBreathRate` | false | No breathing-rate row or screen |
| `isSupportOxygen` | true | SpO2 data exists |
| `isSupportOxygenSwitch` | true | SpO2 row visible as a plain switch |
| `isSupportOxygenTime` | false | No SpO2 schedule sub-screen |
| `isSupportOxygenTest` | false | No on-demand SpO2 test from the app |
| `isSupportMoodPressure` | true | Stress data exists |
| `nonSupportMood` | true | Label is "pressure" only, mood wording is hidden |
| `isSupportMoodPressureSwitch` | true | Stress row visible as a plain switch |
| `isSupportMoodPressureTime` | false | No stress schedule sub-screen |
| `isSupportMoodPressureTest` | false | No on-demand stress test from the app |
| `isSupportMoodpressureFatigue` | false | No fatigue |
| `isSupportHeartRateAlert` | true | HR row opens `HeartRateSettingActivity` (chevron, not switch) |
| `isSupportAlertMinHeart` | true | Low-BPM alert row shown |
| `isSupportHeartSportWarn` | false (interface default) | Exercise HR alert rows hidden |
| `isSupportBT30Agreement` (`isSupportBT3`) | true | Telephone has a third option, `txt_ble_phone` "BLE Phone" |
| `isSupportCallReminder` | true | |
| `isSupportContacts` | true | Frequent Contacts row |
| `isSupportSOSContacts` | true | Emergency Contacts row |
| `isSupportCustomizeSMSReply` | true | SMS quick reply |
| `isSupportSitTimeFunction` | true | Sedentary begin/end/interval rows |
| `isSupportMusicControl` | true | Watch can control phone media |
| `isSupportMultipleSports` | true | |
| `isSupport110SportsModes` | false | |
| `isSupportAccountIdBind` | true | Binding carries an account/user id |
| `isSupportQuaryLanuage` | true | Language list comes from the watch |
| `isSupportReadOxygenSetting` | true | |
| `isSupportReadRateSetting`, `ReadSitSetting`, `ReadBreatheSetting`, `ReadTimeSystem`, `ReadWatchInfo` | false | Those settings are app-held; do not expect a read from the watch |
| `isSupportBandFindPhoneFunction` | false | No "find phone" toggle in settings |
| `isSupportBandQuickSwitchSetting` | false | |
| `isSupportUpToStandard` | false | S4/S12 only |
| `isSupportTodayWeatherForecast` | false | S3/S5 only |
| `isUserIDRestartDevice` | true | |
| `isHuaweiHeartRateStatus`, `isUpdateSportHeartRateList` | true | |

Unreachable on S7 (the only launch sites are for other backends):

| Screen | Launched only from |
| --- | --- |
| `settings2/memu/MenuActivity` | `EASettingInfoManager` |
| `settings2/password/PasswordSwitchActivity`, `PasswordActivity` | `JLSettingInfoManager` |
| `standby/StandbyDialActivity`, `TimePeriodDialog` | `JLSettingInfoManager`, `UTEPedSettingInfoManager` |
| `settings2/moresetting/UpToStandardActivity` | `NoticeRemindActivity` row hidden on S7 |
| `schedule/AlarmScheduleActivity`, `s3/*`, `s9/*` | other models (`tv_schedule` hidden on S7) |
| `TelephoneS3Activity`, `TelephoneS9Activity` | S3/S5, S9 |
| `WatchSettingMoreActivity`, `ClockSettingActivity`, `WatchSettingCameraActivity` | dead code: no live launcher (`WatchSettingCameraActivity` is launched only by the dead `WatchSettingMoreActivity`) |
| `TargetRemindActivity`, `CameraAlbumActivity` | no `.class` launch found |

### Device tab: `WatchSetting2Fragment` + `WatchSetting2VM` (`frag_watch_settings`)

Purpose: the settings panel for the connected watch, shown inside the device tab. Fork "dashboard" docs cover how it is hosted.

Top to bottom on S7:

1. `face_layout` card: `face_watch_icon` (`curWatchBean.getIcon()` URI), `tv_face_title` `watch_settting_facetitle` "Watch Faces", `tv_face_info` `watch_face_tip` "Plentiful watch face to match your style". Tap: `DialMarketActivity`. No connection required.
2. Two side-by-side tiles:
   - `ll_health_monitor` (`ic_health_monitor`) `watch_setting_health` "Health monitoring": `SettingHealthMonitorActivity`.
   - `ll_notifier` (`ic_notifier`) `txt_notice_remind` "Notice Remind": `NoticeRemindActivity`.
3. Grouped tile block:
   - `tv_telephone` `txt_telephone` "Telephone": `TelephoneActivity` (base class on S7; S3/S5 and S9 branch elsewhere).
   - `tv_clock` `txt_clock` "Clock": `AlarmS7Activity` with bundle `AppConstants.IntentKey.KEY=false`.
   - `tv_take_photos` `camera` "Camera": `WatchCameraActivity`.
   - `tv_weather` `txt_weather` "Weather": `WeatherActivity`, extra `WeatherBean` = `QWM.getWeatherBean()`.
4. `sb_find_watch` SettingBar `watch_setting_find_watch` "Find watch": `QWM.findWatch()` (no screen).
5. `sb_more_setting` `txt_watch_settings` "Watch settings": `WatchSettingMoreActivity2`.
6. `layout_upgrade`: `ic_firmware_update`, `watch_setting_firmware` "Firmware upgrade", `tv_version` (`getShowFirmwareVersionString()`), `view_red` dot when an update exists, chevron. Tap: `WatchOTAActivity`, extra `curVersion`.
7. `sb_permission` `txt_permission_settings` "Background program running permission": `SettingBackgroundGuideActivity`, extra `startType=1`, no transition animation.
8. `sb_about_devices` `txt_about_devices` "About device": `WatchInfoActivity`.
9. Overlay `watch_update_dialog` (`view/WatchUpdateDialog`), gone by default.

Hidden on S7 (set in `onResume`): `tv_schedule`, `tv_find_watch`, `sb_take_photos`. That is, on S7 Find watch is a SettingBar row and Camera is a tile; both variants exist in the layout.

Connection gate: `isBleConnected()` guards health monitor, notifier, telephone, camera, find watch and upgrade. Failure: toast `v2_history_disconnect`. Not gated: dial market, clock, weather, more settings, permission, about.

Events (EventBus code):

- 1007: refresh `tv_version`, then `getFirmwareVersion()`. This is what triggers the update check.
- 1033 (fast status): re-run `onResume`.
- 1035 with value 2: hide `watch_update_dialog`.

Update check (`WatchSetting2VM.getFirmwareVersion`): `WatchAPI.getWatchService().getFirmwareVersion("public/getFirmwareVersion", flageid, vendorId, "2", firmwareVersion, deviceName)`. A result without `firmwareUrl` and `currentVersion` counts as no update.

Update prompt logic (`setFirmwareVersion`):

- `upgradeType == 1`: always prompt.
- Otherwise a LitePal `KeyValueBean` keyed `mac + modelId + currentVersion` stores whether to keep prompting (default true on first sight).
- If prompting and connected: posts `EVENT_WATCH_SHOWUPDATEDIALOG` value 1 and shows the overlay; otherwise value 2.
- `view_red` shows whenever a version exists, even if the prompt was dismissed.

`WatchUpdateDialog`: shows `tvUpdateVersion` "V"+`currentVersion`, `tvUpdateContent` `versionInfo`; `upgradeType==1` hides `btn_update_cancel` (forced update, `view/WatchUpdateDialog.java:117`). Dismiss writes `false` to the same KeyValueBean. Upgrade opens `WatchOTAActivity`; disconnected gives `v2_history_disconnect`.

### `NoticeRemindActivity` (`act_notice_remind`)

Title `txt_notice_remind` "Notice Remind", back. Korean locale swaps to `txt_notice_remind_ko2` (not needed).

| Row | Icon | Label | Right text | Tap |
| --- | --- | --- | --- | --- |
| `layout_notice_remind` | `ic_notice_remind` | `txt_notice_remind` | `tv_notice_remind`: `watch_on`/`watch_off` from `APPNotificationMamager.isMessageOpen()` | `SettingNotificationActivity` |
| `layout_sms_remind` | `ic_sms_remind` | `txt_sms_remind` "SMS notice" | `tv_sms_remind`: `isSMSOpen()` | `SMSRemindActivity` |
| `layout_sedentary_remind` | `ic_sedentary_remind` | `watch_setting_sedentary` "Sedentary Warning" | `tv_sms_notice`: `HH:mm~HH:mm` if open, else `watch_off` | `SettingSecondActivity type=2`; disconnected gives `v2_history_disconnect` |
| `layout_compliance_reminder` | | | | Hidden on S7 |

### `SettingNotificationActivity` (`activity_watchsetting_notification`)

Title `watch_setting_notify`.

- `permission_tiplayout`: stack of `AlarmTipView` banners. If message+SMS are on and permission missing: `watch_tip_sms` (requests `RECEIVE_SMS`), `watch_tip_contact` (requests `READ_CONTACTS`).
- `switch_layout`: `message_titleview` `txt_notice` "App Notification", `message_switch`, `message_infotext` `watch_setting_message_tip`.
- `app_listview`: hidden unless the switch is on. Fade animation `alpha_show_200`/`alpha_hide_200`.

Rows (`item_watch_appnotifiy_switch`, `WatchAppNotifyAdapter`): LitePal `NotificationAppBean` rows excluding `default.phonecall` and `default.sms`, built-ins first, custom after, then an appended `default.other` row (`watch_settting_addotherapp`, icon `asset:///image/watchapp_other.png`) that opens `SettingNotificationOtherActivity`.

Actions:

- Switch on without listener access: dialog `watch_notify_tip_title` / `watch_notify_permission`, OK `backset_goto` opens `android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS`, Cancel resets the switch. On return, `isSetMessage` turns the feature on.
- `intiView()` runs on resume. If listener access was revoked it forces the master switch off.
- Row tap toggles `isNotify`, saves.

### `SettingNotificationOtherActivity` (`activity_watchsetting_notification_others`)

Title `watch_setting_addapp`. Loading spinner, then a list of installed non-system apps with a launcher icon or logo, excluding self and apps whose label contains their package name, sorted by pinyin of the name. Filter: `(applicationInfo.flags & 1) <= 0`. Tap toggles custom: on sets `isNotify=true`, `appType=4`, saves; off deletes the row. Already-saved built-ins (`appType != 4`) are excluded from the list.

### `SettingNotificationIncomingCallActivity`

Unreachable from the S7 path (superseded by Telephone); reuses `activity_watchsetting_notification` with `watch_setting_incomingcall` text. Skip it.

### `SMSRemindActivity` (`act_sms_remind`)

Title `watch_guide_step4_sms` "SMS notice".

- `layout_sms_switch`: `txt_sms_remind_switch` "Enable SMS reminder", `sw_sms_remind`, tip `txt_sms_remind_tip1`.
- `layout_sms_reply` (`invisible` in layout): `txt_sms_reply`, `tv_quick_reply`, right `tv_sms_quick_reply` (On/Off from SP `SP_QUICK_REPLY`). Tap: `SMSQuickReplyActivity`.

Switch on: asks `READ_CONTACTS` + `RECEIVE_SMS` with `showSMSRemindExplainDialog`; granted calls `QWM.setSMSNotification(true)`; denied forever shows `showOpenAppSettingSMSRemindDialog` and resets. Off: `setSMSNotification(false)`. Backing row: `NotificationAppBean` `default.sms`.

### `SMSQuickReplyActivity` (`act_sms_quick_reply`)

- `sw_quick_reply` (SP `SP_QUICK_REPLY`).
- `layout_sms_reply`: `recycler_reply` list of `QuickReplyBean`. Invisible when off.
- `tv_edit` and the add row are gone: the list has a fixed size of 3.

On: loads LitePal `QuickReplyBean`, seeding from `R.array.quick_reply` (`txt_quick_reply1..3`) on first use, then `QWM.syncCustomizeSMS(list)`. Off: `syncCustomizeSMS(null)`. Either way `QWM.sendEndCallReplySmsStatus(on)`. Row tap: `NewlyAddedQuickReplyActivity` with extra `data` = position+1, used as a LitePal id.

### `NewlyAddedQuickReplyActivity` (`act_newly_added_quick_reply`)

Title `txt_sms_reply`, `tv_save` `save`. `ed_reply` hint `txt_sms_reply_tips`, `clear_reply`. Empty input: toast `txt_sms_reply_tips`. Save: update bean, post BusEvent 256 (list reloads and re-syncs), toast `txt_save_success`, finish.

### `TelephoneActivity` + `TelephoneAVM` (`act_telephone`): the S7 variant

Title `txt_telephone` "Telephone". On entry calls `QWM.queryDeviceBt3State()`.

1. `txt_accept_phone_notice` caption.
2. `recycler_phone` single-select list (`PhoneFunSelectAdapter`) from `R.array.phone_select` + `phone_tips`:
   - 0 `txt_close` / `txt_close_tips`
   - 1 `txt_call_remind` / `txt_call_remind_tips`
   - 2 `txt_ble_phone` / `txt_ble_phone_tips` (only because `isSupportBT3`)
3. `tv_solve` `txt_meet_problem`: opens `CallRemindGuideActivity` with a URL from `obtainCallerReminderGuide(vendorId)` (fetched if not cached).
4. Delay section `tv_delay` `txt_remind_setting` + `layout_delay`: `txt_delay_remind` `sw_delay`; `layout_delay_time` `txt_delay_duration` `tv_time`. Visible only in option 1. Picker `CustomCommonPicket`, 3 to 30 seconds. Default 3. Stored in SP `SP_DELAY`, `SP_DELAY_TIME`, and SPManager `SPKEY_CALL_TIMEOUT_ENABLE`, `SPKEY_CALL_TIMEOUT` (ms).
5. `tv_telephone` `txt_watch_phone_setting` header.
6. `layout_top_contacts`: `txt_top_contacts`, `oxygen_infotext` `txt_top_contacts_tips` with `curWatchBean.getContactsMaxNum()`. Tap: `UserContactsActivity`.
7. `layout_sos_contacts`: `txt_sos_contacts` + tip. Tap: `EmergentContactsActivity`.
8. `tv_reply_sms` + `layout_sms_reply`: `txt_sms_reply`, On/Off. Tap: `SMSQuickReplyActivity`. Shown only while option 1 or 2 is active.

Actions:

- Option 0: `setCallNotify(false)`, BT off, hide delay and quick reply (which also clears `SP_QUICK_REPLY` and sends `sendEndCallReplySmsStatus(false)`).
- Option 1 or 2: `permissionGroup("SMS","CONTACTS","PHONE")` with `showCallRemindExplainDialog`. Cancel returns selection to 0. Granted: `setCallNotify(true)`, `QWM.registerPhoneStateListener()`, then option 2 calls `openDeviceBt3(true)` and sets `SP_BLE_PHONE`, option 1 calls `openDeviceBt3(false)`. Denied forever: `showOpenAppSettingDialog(permission_denied_forever_call)`.
- BusEvent 12290 carries the watch BT3 state. Value 1 forces option 2 and re-requests permissions.
- `isBlePhone()` reads `SP_BLE_PHONE`; initial selection is 2 when BT is on and the call feature is on, 1 when only the call feature is on, otherwise 0.

### `CallRemindGuideActivity` (`act_call_remind_guide`)

`fl_container` hosting `WebViewFragment` with the URL extra. Back only. Empty URL: blank. Cloud-dependent.

### `UserContactsActivity` + `UserContactsVM` (`act_user_contact`)

Title `txt_top_contacts`, `tv_edit` toggling `txt_edit`/`complete`. `recycler_contacts` in a card. Bottom `tv_add` (`ic_add`, `txt_added`).

Data is account-bound, not local: `WatchAPI.getContactsService().findUserContacts()`, `deleteUserContacts(id)`, and `QWM.deleteAllContact()` + `sendContactsStart(list)` to resync the watch. Add: `READ_CONTACTS`, then `SelectContactsActivity`. Rebuild this on local storage.

### `EmergentContactsActivity` + `EmergentContactsVM` (`act_emergent_contact`)

Same shape, title `txt_sos_contacts`. Calls `QWM.querySosCallContactsCount()`. Backed by `findEmergencyContacts`, `addEmergencyContacts`, `deleteEmergencyContacts`. Sync: `QWM.syncSosCallContacts(list)`, sending only `result.get(0)`, and `UTEWatchManager.syncSosCallContacts` also uses only `list.get(0)`, so the watch stores one SOS contact. Sync with an empty list is a no-op, not a clear (`null` just advances the command queue). Reorder is supported in edit mode (tip `txt_sos_contacts_tips` "support sorting"), and the reorder re-posts via `addEmergencyContacts`. Toasts `txt_syncing`, `txt_sync_success`. Denied forever: `txt_permission_denied_forever_contacts`.

### `SelectContactsActivity` + `SelectContactsVM` (`act_select_contacts`)

Title `txt_select_contacts`, `tv_commit` `commit` (invisible until selection), `lv_contacts` with `layout_tips` letter index (`ContactSortBean`, `PinyinComparator`). Extra `type` default 1. Selection cap `getContactsMaxNum()`; over the limit toast `txt_top_contacts_tips`. Commit posts to `addUserContacts` or `addEmergencyContacts`, then finishes.

### `SettingHealthMonitorActivity` (`activity_watchsetting_healthmonitor`)

Title `watch_setting_health`. On S7:

1. `heart_rate_layout`: `watch_setting_heartrate` "Auto heart rate monitoring", `heart_rate_title` tip (`auto_heart_rate_tips`, only when on), `heart_rate_morebtn` On/Off (switch hidden). Tap: `HeartRateSettingActivity`.
2. `oxygen_layout`: `watch_setting_oxygen`, `oxygen_infotext`, `oxygen_switch`. Toggle: start 0, end 1439, keeps interval, `setOxygenAutomaticTest(on, interval)`, `WatchHttpAPI.updateWatchInfo(["oxygenOpen"])`. Info: `00:00~23:59 | {interval}` or `watch_setting_oxygen_msg`.
3. `moodpressure_layout`: title `watch_setting_pressure`, info `watch_setting_pressure_msg` when off, `moodpressure_switch`. Same pattern with `setMoodPressureAutomaticTest`.
4. `breathe_layout`: hidden.

No connection check on SpO2 or stress toggles (they still call the watch).

### `HeartRateSettingActivity` + `HeartRateVM` (`activity_heart_rate_setting`)

Title `watch_setting_heartrate`.

1. `heart_rate_layout`: `watch_setting_heartrate`, tip, `heart_rate_switch`: `QWM.setWatch24HourRate(on)`.
2. `heart_health_layout`: gone.
3. `heart_rate_warning_layout2`: `heart_health_test` "Heart health monitoring", `heart_rate_warning_switch`: `setAlertHeartRateOn(on)`. Shows rows 4 and 5.
4. `max_heart_rate_layout`: `alert_max_heart_rate`, `max_heart_rate_morebtn` `{n} bpm` (`minutes2` is the unit string). `HeartRateDialog` 100 to 170 step 10, `setAlertMaxHeart`.
5. `min_heart_rate_layout`: `alert_min_heart_rate`. 40 to 60 step 5, `setAlertMinHeart`.
6. `sport_warning_*`: hidden on S7 (`isSupportHeartSportWarn` false).

A long-press test mode exists in the source (`isTest`, toast "测试模式") with wider ranges; it is not wired on the title in the decompiled output. Omit it.

### `SettingSecondActivity` (`activity_watchsetting_second`): shared schedule editor

Extra `type`. Right button `save`. Rows: `switch_layout`, `begin_itemlayout`, `end_itemlayout`, `interval_itemlayout`. Pickers: `HourMinuteDialog`, `IntevalChooseDialog`. Back with changes: `common_tip` / `watchsetting_save_tip`, Save or Cancel. Start and end both 0: toast `tip_start_time`.

| type | S7 use | Title | Intervals | Save calls |
| --- | --- | --- | --- | --- |
| 2 | Sedentary | `watch_setting_sedentary` | Fixed `{60}`, interval chevron removed and row not tappable | `setSedentaryRemind(on, interval, start, end)` |
| 3 | Do Not Disturb | `watch_setting_disturb` | Interval row hidden | `setDisturbRemind(on, start, end)`; forces `disturbFirmwareOpen=false` |
| 1, 5, 11 | Not reachable | | | |

Off hides begin/end/interval. Save persists `QCYWatchBean`, then `WatchHttpAPI.updateWatchInfo(fields)`.

Refreshes on EventBus 1033 (fast status). DND: when `disturbFirmwareOpen` is set, start/end show 00:00~23:59 (`WatchUitls.doNotDisturbMode2` also shapes `readDisturb`).

### `WatchSettingMoreActivity2` + `WatchSettingMoreVM` (`activity_watchsetting_moresetting`)

Title `watch_setting_more`. `content_recycleview`, adapter view types: 1 key/info (`item_moresetting_key_info`), 2 switch (`item_moresetting_key_switch`), 3 single destructive button (`item_moresetting_single_btn`, colour `v2_textdelete`). Row reads and writes use reflection on method names; replace with a plain table.

S7 rows in order (`UTEWatchSettingInfoManager.getSupportSettingList`):

| # | Type | Label | Read | Tap |
| --- | --- | --- | --- | --- |
| 1 | switch | `watch_setting_raisbrightscreen` | `raisbrightScreen` | `setRaisHandbrightScreenSwitch(z)`, then `updateWatchInfo(handBrightScreenSwitchOpen)` |
| 2 | info | `watch_setting_disturb` | `readDisturb` | `SettingSecondActivity type=3` |
| 3 | info | `watch_setting_screen_time` | `readScreenTime` "{n}s" | `IntevalChooseDialog` {5, 10, 15} s (S7-specific), `setOffScreenTime`, `updateWatchInfo(offScreenTime)` |
| 4 | info | `watch_setting_device_language` | `readDeviceLanguage` | `SettingLanguageListActivity` |
| 5 | info | `watch_setting_unit` | `readUnit` | `SettingUnitListActivity` |
| 6 | info | `watch_setting_timesystem` | `readHourType` | `SettingHourTypeListActivity` |
| 7 | info | `txt_reset` | none | Confirm `txt_reset`?/`txt_reset_message`, `QWM.deleteDevicesAllData()`, BusEvent 20480 finishes the screen |
| 8 | button | `watch_setting_unbind` | none | Confirm `watch_setting_unbind_tip`, wait dialog (10 s cap), `QWM.unBindCurDevice`, then on either result BusEvent 20480, EventBus `EVENT_REFRESH_DEVICEMAIN_FRAGMENT2`, `WatchUitls.deleteAllLocalData()`. Also `ClassicBtUtil.unPairDevices` on the stored classic address (`SP_BLE_ADDRESS+mac`) |

Disconnected rows 1, 2, 3: toast `v2_history_disconnect`.

`onResume`: `getWatchLanguage()`; on S7 additionally `getDonDisturbInfo()` and `queryScreenTime()`, then re-render after 2000 ms. `initData` calls `readWatchInfoSetting()`.

### List pickers (`activity_watchsetting_itemlist`)

- `SettingUnitListActivity`: title from extra. Two sections on S7 per `tv_unit_title` `units_metric_and_imperial` + `app_listview`, and `tv_temperature_title` `units_temperature` + `lv_temperature`. Unit tap: `QWM.setWatchUnit(i)`. Temperature tap: saves `celsiusFahrenheitValue`, then `QWM.setTemperatureUnit(i)` (UTE branch), then EventBus 2002.
- `SettingHourTypeListActivity`: `setWatchHour(i)`.
- `SettingLanguageListActivity`: list is `UTEWatchManager.getSupportLanguageList()` filtered to >= 0, extra `SupportLanguage`. Names from `DeviceLanguageUtil.getLanguageStringID`. Tap: `setWatchLanguage(i)`.

### `WatchInfoActivity` (`activity_watch_detail`): "Device information"

Title `controlpan_earphoneinfo`. Confirmed class for the screenshot.

| Row | Label key | Source |
| --- | --- | --- |
| Image | | `watch_image` = `QCYWatchBean.getIcon()` (cloud URL) |
| Product ID | `deviceinfo_id` | `String.valueOf(modelId)` |
| Model | `deviceinfo_name` | `getSubTitle()` |
| Product name | `product_name` | `WatchUitls.splitProductName`: `name` cut at the first `(` |
| Manufacturer | `deviceinfo_manufactor` | Hardcoded `QCY` in the layout |
| MAC Address | `deviceinfo_mac` | `getMac()` |
| Firmware version | `deviceinfo_version` | `getShowFirmwareVersionString()`; for 0xB000 models this is the raw firmware version (the AP/B/R regex applies only to EA and JL) |

Long-press log download handlers exist but are unwired private lambdas. Omit them.

### `FindPhoneNotificationActivity` (`activity_findphone_notification`)

Started from `WatchBackgroundService`, when the watch triggers find-phone. Modal card, `dialog_title` `watch_findphone_tip`, `ok_btn` `dialog_ok`. OK calls `QWM.phoneFinded()`, then finishes.

### `SettingBackgroundGuideActivity` (`activity_watch_background_guide`)

Translucent wizard of stacked cards. See `android-platform.md` for behaviour. Steps: `guide1_layout` intro, `guide2_layout` lock in recents, `guide3_layout` battery settings, `guide4_layout` feature picker (`call_checkbox`, `app_checkbox`, `sms_checkbox` hidden), `guide5_layout` confirm, `guide6_layout` permission link.

### Alarms: `AlarmS7Activity` (`act_schedule`) + `AlarmS7ListAdapter` (`item_alarm`)

Toolbar title `txt_alarm_clock`, right icon `ic_added2` (add). `rv_schedule` `SlideRecyclerView`, swipe reveals `delete_button` `common_delete`. Empty: `no_record_tv` `no_record` "No records".

Row: `tv_type` time text, `tv_time` repeat text, `sw_alarm`. Data lives on the watch: `getUteBleConnection().getAlarmList()` on open and on BusEvent 8196. Switch or delete writes the whole list via `setAlarmList`.

Tap: `AddEditS7AlarmActivity` with the entry. Add: same screen, edit false.

### `AddEditS7AlarmActivity` + `AddEditS7AlarmVM` (`act_add_schedule`)

Top bar `tv_cancel`, `tv_title` (`txt_add_alarm_clock` when adding), `tv_save` `dialog_ok`.

- `wv_hour`, `wv_minute` wheels, 00-23 and 00-59.
- `sb_schedule_type` relabelled `label`, value defaults to `txt_alarm_clock`. Tap: XPopup input confirm, max 6 chars, over limit toast `txt_character_limit`.
- `sb_repeat` `txt_repeat`, default `txt_only_once`. Tap: `DialogAffairPopup` with Mon..Sun plus only-once.
- `sb_later`, `sb_remind_method`: hidden.

Cycle bitmask: bit0 Sun, bit1 Mon, ..., bit6 Sat. 0 = once, 62 = weekdays, 127 = every day. Labels `txt_only_once`, `txt_weekday`, `txt_every_day`, or a list of `sun`..`sat`.

Save: new `Alarm(index=size+1, name, cycle, hour, minute, enable=true)`, or mutate the match on `mIndex`, then `setAlarmList(all)`, BusEvent 8196, finish after 200 ms.

### `WatchCameraActivity` (`act_watch_camera`)

CameraX preview `pv_view`. `iv_photo_preview` last photo (circle crop, default `watch_icon_pictureview`), opens gallery. `iv_take_photo` shutter. `iv_switch_cameras`. `anim_view` capture flash. No title bar.

Permissions: API 33+ `CAMERA`; API 29-32 `READ_EXTERNAL_STORAGE` + `CAMERA`; below that also `WRITE_EXTERNAL_STORAGE`. Explain dialog `showCameraExplainDialog`; denied forever `rationale_camera`.

Lifecycle: `QWM.setShakeMode(true)` on start, `false` on stop and destroy. Watch shutter arrives as EventBus `EVENT_WATCH_TAKEPHOTO` 1019 (`takePhoto()`). `EVENT_WATCH_CLOSECAMERA` 1018 finishes the screen unless paused. Saved to the gallery with `saveImageToGallery`.

### Dials

Cloud-dependent in every path. Requests go through `WatchHttpAPI`; see `cloud-api.md` for formats.

#### `DialMarketActivity` (`activity_dialmarket`)

Header `watch_dial_market`, right `right_tv` `my_watch_face` (opens `DialLocationActivity`). `refresh_layout` + `dial_recyclerview`.

`requestDialNewList(modelId)` = `userWatch/getWatchDialListByTypeNew?modelId=47860`. Response `data[]` of `{name, type, faceList[]}` is flattened into sections: header (`JSONKEY_TYPE`=1) with "more" (`parentType`, `styleType`, `name`, opening `DialOnLineListActivity`) followed by face tiles (type 3). Cached in disk cache `CACHE_WATCH_DIAL_DATA`. A custom-dial entry (type 2) is inserted at the top for section 0 when `CustomDialBean` rows exist; it opens `CustomDialInfoActivity`. Face tap: `DialInfoActivity` with `itemJson` and `faceItems`. Failure: toast the error, refresh stops.

#### `DialOnLineListActivity` (`activity_dial_online`)

Title from extra. Paged list from `requestDialListWithStyle(modelId, styleType, pageNum)`, page size 21. Tap: `DialInfoActivity`.

#### `DialInfoActivity` (`activity_dialinfo`)

Modal over blurred backdrop. `title`, `content` (desc), `apply` (model name), `close_image`. `recycler_view` horizontal carousel of faces. `sync_layout` with `progress_bar` and `sync_btn` `set_watch_face`. Footer `sync_tips` disclaimer.

Flow: check connected (`function_needs_connected_watch`), not syncing (`device_sync_data`), then `checkFaceSpaceCount(sortPage)`. For UTE this reads `getWatchFaceInfo(0)` and passes when `getDeleteFaceCount() < 2`. Full: `DialogOnLineFaceSelect` to pick a face to replace. Then `QWM.syncWatchDial(url, name, ...)`.

States: `watch_dial_downloading`, `watch_dial_synchronizing {n}%`, success toast `complete` with `toast_complete`. Errors `dial_too_large`, `set_dial_face_fail`. Leaving while syncing: `syncing_not_quit`. Disconnect mid-sync: `dialog_connect_fail`.

#### `DialLocationActivity` (`activity_diallocation`): "my watch face"

Header `my_watch_face`, `right_tv` toggles `watch_edit`/`dialog_cancel`. List merges sections `txt_dialface_online` and `txt_dialface_download`. Edit mode: `selectall_checkbox`, `delete_button`, calling `QWM.deleteDialFace(sortPage)` and `deleteWatchDialRecord`.

#### `CustomDialInfoActivity` (`activity_customdialinfo`) with `UTEActsCustomPresenter`

**S7 uses `UTEActsCustomPresenter`**, chosen by `UTEWatchManager.checkDevice`. `UTECustomPresenter` is the fallback for the UTEPed family only.

Top: `back_img`, `watch_dial_custom`, `reset_tv` `device_reset`. `display_viewpager` of templates with `circleIndicator` when more than one. `sync_layout` `watch_dial_synchronize`. `image_select_layout` `picture` "Image". `custom_text_layout` is hidden on S7, so S7 has no text-colour picker and `TextColorActivity` is effectively unreachable.

Templates: LitePal `CustomDialBean` with `status != 0` whose local file exists, sourced from `userWatch/getWatchDialList` (`requestCustomDial`). Missing files retrigger the download. Preview through `PicUtils` with `getRoundRadio()` 40. Resolution: `getWatchFaceParams()` width*height, fallback `540*540`.

Image: gallery and crop (`CropImageActivity`, result 1004) sized to that resolution.

Sync: writes `act_custom_dial_bg.png` to app cache, `setImageWatchFace(ImageWatchFaceConfig{positionIndex=1, images=[{index 0, name "bgimg"}]})`, then `uploadImageWatchFace(file, 0, callback)`. `WatchFaceCustomListener` status maps to `onlineDialStatus`: 5 to 2, 6 to 3, 7 to 4, 11 to -1. Bundled `assets/DialCustom` holds `dial_1_circle_240x240`, `dial_2_square_240x240`, `dial_10001_square_320x360`: none matches the 540*540 fallback, so S7 templates must come from the cloud list (`CustomDialBean.localFilePath`).

`CameraAlbumActivity`: no launcher found. `TextColorActivity`: launched only from the hidden text control.

### `WatchOTAActivity` (`activity_ota`) with `ActWatchOTAPresenter`

**S7 uses `ActWatchOTAPresenter` + `ActsOtaUtil`**, chosen by `UTEWatchManager.checkDevice`. Extra `curVersion`.

States (one visible at a time): `load_layout` `ota_loading_tip`; `pre_update_layout` image `v2ic_ota_newimg`, `update_last`, `update_curent`, `describe_text`, `update_btn`; `updateing_layout` circle percent, `tip_marqueeView` (`ota_download`, `v2_ota_tip2`, `v2_ota_tip3`); `last_update_layout` `update_cur_new`; `error_update_layout` `v2pic_otafail`, `v2_ota_otafail`, plus detail (`ota_timeout`, `ota_network_bad`, `txt_watch_update_error`); `success_update_layout` `v2pic_otasuccess`, `update_success`, `ota_success_backbtn`, countdown `ota_success_backtimeout`.

Pre-flight: battery < 20 gives `txt_ota_lowbattery` and blocks. Confirm dialog `watch_careful` / `watch_ota_carefultip`. Then download (`ota_download`), `presenter.startOta(path)`. `ActsOtaUtil` uses the Actions (ACTS) OTA manager over the UTE GATT (`UteBleClient.getBluetoothGatt()`, `setOnGattCallbackListener`), and `UTEWatchManager.setOTAing(true)` while running. Result reports through `uploadOtaResult`. Exit during transfer is blocked by the tip text, not verified as a hard lock.

### Binding the watch (watch path, no QR)

Entry and the device-picker UI are covered in the top-level "add device" section. Screens below extend `BindBaseActivity`, which provides the Bluetooth-off dialog (`main_openbluetooth`), scan-permission banners (`location_toolview`) and the retry dialog (`v2_dialog_noearphone_title`).

Excluded: `qrcode_iv`, `QRcodeWatch*Activity`, `BindingFromQRActivity`, and scan-tip QR dialogs.

Product metadata (`name`, `subTitle`, `icon`, bind step text and images) comes from the cloud product list. `BindWatchManager.setInfoFromJson` matches `vendorId == modelId` and copies it into `QCYWatchBean`. Each step screen overrides its title, text and image from `WatchProductBean` bind-process entries (keys `BIND_KEY_TURNONTHEWATCH`, `BIND_KEY_BINDING`, `BIND_KEY_READY_PAIR`, `BIND_KEY_READY_FAIL`), falling back to the layout strings. For a local-only rebuild, hardcode one record for 47860.

`checkOneWatchBind(context)`: if a watch is already bound, shows `BindWatchCheckDialog` to replace it. The app allows one watch.

#### `ScanWatchActivity` (`activity_scan_watch`)

`back_iv`, title `scan_search_to_add`, `ripple_animationview`, `icon_simpleview`, `tip_marqueeView` cycling `v2_scan_tip1..3`, `scanresult_linearlayout` of `item_autoscan` rows (`getScanName()`, `common_connect`). Unknown products and duplicates are dropped (`setInfoFromJson == null` or `checkList`). Row tap: `setBindingWatchProduct`, then `BindingActivity`. Scan stop: `BleScanManager.removeWatchScanFlag(4)`.

#### `TurnOnWatchActivity` (`activity_bind_turnon_watch`)

`turn_on_the_watch`, `press_and_hold_power_button`, `pair_succ_iv` product image, `done_tv` `done`. Done: scan screen with extra `requestActivity=TurnOnWatchActivity`.

#### `BindingActivity` (`activity_binding`)

`binding`, `binding_close_phone`, `binding_img` with `binding_progress` ring. Moves on to `PairReadyActivity`.

#### `PairReadyActivity` (`activity_pair_ready`)

`ready_pair`, `confirm_pairing`, `ready_iv`. Calls `QWM.bindWatch(bean)` and starts a 1 Hz ticker.

- 1024 `EVENT_WATCH_BIND_CONNECT_COMPARE_SUCCESS`: stop ticker, `BindWatchUtils.bindFinish`: if the user profile has gender, weight and height, post the device-refresh event and close the bind stack; otherwise open `UserInfoV3Activity`.
- 1001 `EVENT_WATCH_DISCONNECTED`: S7 is `isUserIDRestartDevice`, so the watch reboots after receiving the user id and the app retries `bindWatch` after 8000 ms. Do not treat this first disconnect as failure.
- 1028 (cancelled on watch), 1029 (BLE timeout): `pairFail()`. Ticker reaching 30 s also fails; on non-restart models a disconnect after 25 s fails.
- Back: `QWM.clickToUnpair()`.

#### `PairSuccessActivity` (`activity_pair_success`)

`paired_successfully`, `paired_success_tip1`, image, `done_tv` (closes the bind stack). No `.class` launcher exists in the decompiled source, so `bindFinish` skips it; treat as an optional screen.

#### `PairFailActivity` (`activity_pair_fail`)

`paired_failed`, `pair_fail_img`, scrollable `pair_fail_msg_tv` (HTML with clickable links opening help with title `txt_more_help`), `reconnect_btn` `reconnect`. Extra `EXTRA_MODEL_ID`. A late 1024 still completes binding.

## 5. Earbuds UI (QCY Buds ANC, modelId/vendorId 32882 = 0x8072, JieLi)

Paths are relative to `com/qcymall/earphonesetup/` unless they start with `res/`. Layout names are real resource names. Strings are shown as `key` ("English"). Status labels: **Confirmed** = read from code or bundled data. **Inferred** = reasoned from code, not proven for this device. **Unknown** = only the cloud JSON or a real device can answer.

### 0. Key facts for 0x8072

| Question | Answer | Status |
|---|---|---|
| Vendor branch | `Devicebind.isJLDevice()`: `(vendorId & 0xF0) == 0x70`; 0x8072 & 0xF0 = 0x70, so JieLi | Confirmed |
| TWS or single | `isNotTWS()`: `(id & 0xF00)` is 0x100 or 0x300; for 0x8072 it is 0x000, so TWS (left/right/case battery UI) | Confirmed |
| OTA-only device | `isOTAOnlyDevice()`: `(id & 0xF00) == 0x200`, or id 16823/16825; false, so it is a normal device | Confirmed |
| `checkCanNotify()` | Returns true because 32882 is not in its 68-entry exclusion list. Battery polls every 30 s, and ANC state is not polled | Confirmed |
| `isH2()`, `isQCCDevice()`, `isHQ3710()` | All false. The H2 "default EQ" layout and QCC paths do not apply | Confirmed |
| In bundled product list `res/raw/qcy_earphone.json` | **No.** That file holds 33 entries with ids 19057 to 19908 only | Confirmed |
| In `localJsonMap` (per-device bundled panel) | **No.** The map is empty (dexdump shows `$1.<init>` only calls `HashMap.<init>`) | Confirmed |
| Control panel available offline | Only the generic `res/raw/controlpan_jl.json`, which has **no ANC, no in-ear, no game mode, etc.** | Confirmed |
| Assets folder JSON for 0x8072 | None. No file in `assets/` or `res/raw/` references 32882 or 0x8072 | Confirmed (grep of sources, `assets/` and `res/raw/`) |
| Actual feature rows for this device | Defined by the cloud `controlPanel` JSON | **Unknown** until captured |

Consequence: the original app cannot render the real Buds ANC UI offline on a fresh install. With no cloud response it also cannot even list the device in scan results, because scan filtering requires the vendor ID to be in the product list (section 2.3).

**Recommendation for the rebuild:** capture the real JSON once from `product/findControlPanels` (`modelId=32882`, `firmwareVersion=<device version>`), or the on-device cache `files/json/earphone_<name>_32882[_lang].json` from the original app. Then ship it as a bundled asset and treat it as the feature config. A rendering engine for the schema below is then trivial, and all 0x8072 conditionals disappear.

### 1. Device-page containers and switching

`DeviceMainFragment` (`fragment_device_v2`) is the Device tab host. `content_layout` holds four hidden/shown fragments. `checkMainFragmentShow(showEarphonePage)`:

| Watch bound? | Earbuds present? | `showEarphonePage` | Shown fragment |
|---|---|---|---|
| yes | yes | false | `WatchEarphoneInfoFragment` (combined home) |
| yes | yes | true | `DeviceInfoFragment` with back arrow (`back_image2`) |
| no | yes | any | `DeviceInfoFragment` (full page, `menu_open_img`) |
| yes | no | any | `WatchInfoFragment` |
| no | no | any | `NoListMainV3Fragment` (Welcome / `v2_nolist_addear` "Add device") |

"Earbuds present" = `EarphoneListManager.getSize() > 0 || getCurDevice() != null`.

Navigation events (EventBus): `1103 EVENT_GO_EARPHONE_PAGE`, `1101 EVENT_GO_WATCH_PAGE`, `1102 EVENT_GO_WATCH_EARPHONE_PAGE` (back to combined home), `68` refresh main view, `67` push `ScanQCYEarphoneFragment`, `93(tab, mode)` set inner tab. The back press on the Status tab also posts 1102 if a watch exists. Back on Sound/Settings first returns to Status.

#### WatchEarphoneInfoFragment (`fragment_watch_earphone_info`): combined home
Purpose: landing page when both watch and earbuds exist. The status bar colour is `color_F2F4F5`.

Top to bottom:
1. Header `title_layout`: `weather_iv`, `weather_temp_tv`, `weather_date_tv`, `iv_add` (`icon_add_white`) to `ScanAllDeviceActivity`.
2. `layout_bluetooth_tip` include: `bluetooth_tv` opens Bluetooth; `location_toolview` requests scan permission.
3. `TodaySEventView #sport4item_view`: watch step data (fork A covers it).
4. `WatchHomeCardView #watchcardview`: tap connects if needed, then goes to the watch page.
5. `EarPhoneHomeCardView #earphonecardview` (`view_home_card_earphone`): `type_iv` (`earbuds` "Earbuds"), `name_tv`, images `iv_earphone_l`/`iv_earphone_r` (or `device_single_iv`), `mask_view` when offline, `status_iv` (`icon_status_online`/`icon_status_offline`), `status_tv` (`status_connected`/`status_connecting`/`status_offline`), `earphone_rv` (history thumbnails, `item_earphone_home`), `ear_battery_layout` with left and right battery. Tap: `EVENT_GO_EARPHONE_PAGE`.
6. `#speakercardview`: excluded (speaker product).

Events: 42 connected (refresh card), 43 disconnected (`setOfflineUI`), 45 battery update.

#### DeviceInfoFragment (`fragment_v2_deviceinfo`): earbud shell
Header `title_layout`:
- `menu_open_img` (`v2ic_main_menu_close`) toggles the history drawer. `back_image2` (`v2ic_left`) is shown only in the combined case and posts 1102.
- Tabs (`CheckedTextView`, tab underline view `shape_black_28`): `status_tab_text` (`v2_deviceinfo_status` "Status"), `eq_tab_text` (`v2_deviceinfo_effect` "Sound"), `setting_tab_text` (`v2_deviceinfo_setting` "Settings").
- `add_image1` (`icon_main_add`) to `ScanAllDeviceActivity`. `menu_open_img2` is gone by default.
- `icon_layout` (`earphone_icon`, hidden by default): opens `EarphoneInfoActivity` if a real device, otherwise goes to Status and starts connecting.

Tip strip `tip_layout` (one of, in priority order; `checkTipStatus`):
1. `bluetooth_toolview` (`main_openbluetooth_tip`): tap shows progress `dialog_bluetooth_opening` and enables Bluetooth.
2. `location_toolview` (`toolview_scandevice`): tap requests scan permission.
3. `gps_enable_layout` (`gps_close`): opens location settings.
4. `flowwindow_toolview` (`flowwindow_tip`): overlay permission page (Quick Connection pop-up only).
5. `disconnect_status_layout` (`main_ble_disconnected`, or `dialog_connecting` with spinner): tap goes to Status and starts reconnect.

Body: `PullDragLayout` with `ViewPager #content_viewpager` (Status, Sound, Settings; offscreen limit 3) and the draggable history drawer `top_drag_layout` (`view_v2_historydev`). Drawer dragging is enabled on the Status tab only (`setSlideable`).

Floating `MusicStatusBtnView #music_statusview`: draggable, snaps left or right. Shown only if the `play mode` (cmd 55) value is not 2, there is no white-noise item (type 108), and `SPManager.MUSIC_CONTROL_SHOW` is true.

History drawer (`view_v2_historydev`): `list_title` (`v2_history_listtitle` "Recently added"), `SlideRecyclerView #history_listview` rows `item_historylist2` (`earphone_icon`, `title_textview`, `describe_textview`, `image_status` or `progress_connecting`, swipe-reveal `delete_button` `common_delete`). Empty state: `nolist_imgview` (`bg_nolist`) plus `noconnectlist` "No connection records". `layout_bottom` (`v2_history_autoscan`, `v2_history_all`) is hidden.
- Tap row: `setCurDevice`, `connectBLE`, close the drawer.
- Delete: `HTTPApi.deleteEarphone` (`devicebind/del`), remove locally, post 68.

Lifecycle:
- `onResume`, when the current device changed: `refreshControlPanJson()`.
- Connected: `readEQData`, `readKeyFunction`, `readSettingStatus`, `readLanuage`, balance read if `isHasBalanceModel`.
- Event 42 (BLE connected): send time, start the battery timer, then read EQ, keys, settings, version, language, then every id in `readCmdIndexList` (20 ms apart).
- Event 48 (version changed): refresh the panel.
- Event 47 failure: dialog `dialog_connect_fail`/`dialog_connect_fail_tip` with buttons `dialog_cancel` and `add_search_rebtn`. The dialog's left action toggles Bluetooth off then on after 1 s.
- Event 90: `createNewFirmwareDialog` to `OTAActivity`.
- Handler 19 (10 s after BLE connect if classic A2DP is not connected): `ShowConnectBluetoothTipActivity`.
- A2DP-connected broadcast with BLE down: auto `connectBLE`.

Note: the original's timer cadence is 30 s for `checkCanNotify()` devices (this one).

### 2. Config-driven panel

#### 2.1 Load order (`ControlpanelJSONManager.requestNewPanelJSON2(force=true, device, cb)`)

Called from `DeviceInfoFragment.refreshControlPanJson`. Steps:
1. Path: `JSONRequestManager.getFunJsonPath("<name>_<vendorId>")`, which is `files/json/earphone_<name_lowercase_no_spaces>_<vendorId>_<lang>.json` if present, else `earphone_<...>.json`. `<lang>` comes from `BuildConfig.SUPPORT_LANGUAGE` (zh, de, it, es, ar, pt, ru, ko, ja, in, fr).
2. If that cached file exists: parse it, `onJsonChange(2)`.
3. Else if `localJsonMap` has the vendor ID: never true (empty map).
4. Else: `isJLDevice()` uses `R.raw.controlpan_jl`, otherwise `R.raw.controlpan_default`. `onJsonChange(0)`.
5. Then POST form `product/findControlPanels` with `modelId`, `firmwareVersion` (`WatchHttpAPI.downOneEarphoneNew`). Response path `data.controlPanel`. It is written to `tmpJson.json`. `FileUtils.isFileSame` copies it over the cache if different (it always returns false, so the code always re-parses and calls `onJsonChange(3)`).

Fallback when the network fails: error is only logged; the UI stays on the cache or the bundled JSON. There is no error UI. `res/raw/controlpan_t11.json` is unreferenced in the decompiled code.

`DeviceInfoFragment` callback after every parse:
- `curDevice.setHasANCList(!isNoShow && any of ANC lists non-empty)`
- `curDevice.setOtaType(getOtaType())`
- Post event 69 (rebuild Sound and Settings)
- `requestCMDData` for every id in `readCmdIndexList`, 100 ms apart

The panel depends on firmware version: the request sends it, and event 48 re-requests on change.

#### 2.2 JSON schema (`controlPanel`)

Root: `{ "layouts": [ <layout>... ] }`. Each layout is routed by integer `type`:

| layout `type` | Parser | Keys read | Result |
|---|---|---|---|
| 1 | `analyseJSONType1` | `name`, `left`, `right`; each side has `single_click`, `double_click`, `three_click`, `long_press`: `{name, voice, music, character, list:[{name, cmd:"01"}]}` | Legacy key rows into `keyFuncJsonOld`, viewType 1. eventIDs L/R: single 1/2, double 3/4, triple 5/6, long 9/10 |
| 2 | `analyseEQJSON` | `name`, `maxdb`, `mindb`, `basedb`, `rebootTip`, `count`, `character`, `freq`, `individuation_eq{}`, `sys_eq[]`, `aux_eq[]`, plus `useNewView`, `volumelevel` on the same object | `musicEQJson`, `sysEQNameMap`, `customEQJson` (the layout minus `sys_eq`). `aux_eq` items get `isAuxMode=true` |
| 3 | `analyseFindJSON` | `name` | "Find" row, viewType 8 |
| 4 | `analyseOtherDetailJSON` | `items[]` (see below) | Rows |
| 6 | `analyseANCJson` | `name`, `alertMSG`, `modes[]{name,img,imgcheck,cmdid}` | Simple ANC mode pager |
| 7 | `analyseANCLavelJson` | `name`, `alertMSG`, `modes[]{name,img,imgcheck,startcmdid,endcmdid}` | ANC with levels |
| 8 | inline | `name` | `hasBalanceModel` (Sound channel card) |
| 9 | `analyseANCSenceJson` | `name`, `alertMSG`, `isNoShow`, `levelNames[]`, `toastMsg[]`, `toastTip`, `toastTip2`, `modes[]` (ANC scene schema below) | Scene ANC pager. Adds read cmd 23; adds 50 if a mode has `envAdaptation` |
| 10 | `analyseJSONType10` | `music{name,event[]}`, `sdMode{name,event[]}`, `touchCheck{}`, `voice{}` (not parsed) | `event[]`: `{name, left{default,defaultFun,eventID,list[{name,cmd:int}]}, right{...}}`. viewType 1 |
| 11 | `analyseANCLavelJsonPercent` | `name`, `modes[]{name,img,imgcheck,describe,ancindex,progress}` | `ItemViewANCPercent` |
| 12 | `analyseANCSenceLavelJsonPercent` | `name`, `modes[]` | `ItemViewANCSencePercent` |
| 14 | inline | `buttons[]{keyName, events[]{eventID,name,defaultFun,list[{name,cmd}]}}` | viewType 10 multi-key (`MutiButtonFunctionView`) |
| 20 | inline | | `hasVolumeModel=true`. Getter has no callers in v2ui, so it is inert |
| 21 | `analyseVoiceTypeJson` | `name` | Stored only; the Timbre UI actually uses the cloud cue-tone list |
| 23 | `analyseGameEQJson` | `sys_eq[]` | Game EQ list, shows Music/Gaming toggle |
| 101 | inline | `title`/`name`, `maxLength` | Pair name row in More settings |
| 102 | inline | `name`, `cmdid`, `desc` | Power manager row |
| 103 | inline | `name`, `cmdid`, `itemName{}` or `subItem[]` | Tone volume row |
| 104 | inline | `name`, `cmdid`, `subItem[{name,cid}]`, `subTitle`, `valueTitle`, `msg`, `ancMsg`, `sensitivity{name,cmdID,items[{name,cid}]}` | In-ear config row |
| 105 | inline | `name`, `effects[]{effectIndex,title,colors[],brights[{name,value}],defaultBright,readColor}` | LED effect row. Reads cmd 53, 54 |
| 106 | inline | `name` | Local music item. Reads cmd 57. Shown only in SD mode |
| 107 | inline | `name`, `cmdid`, `subItem[{name,img,imgcheck,index}]` | `ModeItemSelectView` at bottom of Sound |
| 108 | inline | | `WhiteMusicControlView` on Sound; hides floating music button |
| 109, 110, 112, 113, 114, 116, 117, 118 | inline | Per feature (section 5) | Rows: 109 alarm, 110 fit test, 112 game, 113 pair phone, 114 head action, 116 spatial, 117 AI pick, 118 hearing health |
| 111 | inline | `cmdid`, `subItem[]` | `ModeItemSelectView` at top of Sound. Values 3 or 4 hide EQ (`noShowEq`) |
| 115 | inline | `name`, `cmdid`, `desc`, `actionList[{name,cmd}]`, `sceneList[{name,cmd}]`, `configs[AIAncMode]` | `AIAncItemView` on Sound |
| 1000 | inline | `name`, `icon`, `cmdid`, `subItem[{key,name}]` (builds `itemName{key:name}`) | Row to `SubItemListActivity` |
| 1001 | inline | `name`, `languages`, `cmdid`, `itemKey[]`, `itemName[]` | Row to `SubStringItemListActivity`, shown only if `languages` is empty or contains the system language |

Common row keys: `desc`, `icon`, `languages`, `alert`, `msg`.

`items[]` of layout type 4 (`name` falls back to `title`; `cmdid` is added to `readCmdIndexList`, with 36 deduplicated):

| item `type` | viewType | Behaviour |
|---|---|---|
| 1 | 3 | Firmware row. `manufacturers` sets `otaType` |
| 100 | 7 | Action row with confirm dialog. `character`+`cmd` determine whether `type` is rewritten to 3 (reset: `0000000A`+`01`, or `00001001`+`FF020100`) or 4 (clear pairing: `0000000A`+`02`, or `00001001`+`FF020200`/`FF020300`) |
| 200 to 299 | 6 | Switch. `sub_items[{boolVal,cmd}]`, `character`, `cmdid` (inferred: 201→6, 202→10, 203→16). **Inserted at index 0** of the single list. Type 204, 201, 206 use dedicated JL calls |
| 300 to 399 | 5 | Info row (`msg` to `discribeMSG`). 301 opens the fit test |
| other | 7 | Action row. `jump==1` places it in More settings, otherwise in Settings |

Jadx mangled the branch nesting in this method; the mapping above is the reconstructed intent from the repeated branch bodies and the final `else if` chain. **Inferred**, with high confidence.

ANC scene mode (`ANCSenceSeted`): `name`, `img`, `imgcheck`, `startcmdid`, `endcmdid`, `viewtype`, `describe`, `progress`, `voicecmdid`, `defaultcmd` (default = `startcmdid`), `items[]` (nested sub-scenes), `touchDisable`, `valueDescribes[]`, `envAdaptation[]`, `envName`, `hidePop`, `noSpaceTip`, `ancInvert`.
`viewtype`: 1 = sub-scene pager (`subAnc_itempager`); 2 = level seek bar plus optional voice checkbox; 4 = custom ruler (`layout_anc_custom`); else no extras.

EQ item (`SysEQSeted`): `name`, `img`, `checkimg`, `id` (default index+1), `eqs` (CSV), `q`, `soundDB`, `freq`, `iitType`, plus `alarmMsg`, `alarmTime`, `onlyTws` read by `EQInfoFragment`. Id 11 is the custom-test EQ slot.

Bundled `controlpan_jl.json` has only: type 1 (keys double and triple tap; UUIDs `00000003` to `00000006`), type 2 (10-band, 31 Hz to 16 kHz, -8 to 8 dB per `mindb`/`maxdb`=8, presets Default, Pop, Bass, Rock, Soft, Classic), type 4 (Reset to default; Clean pairing records).

#### 2.3 Product list (image, title, colours, connection guide)

`requestAllEarphoneList` / `requestCommonProductList`: cache `files/json/qcy_products_<lang>.json`, else raw `qcy_earphone`, then refresh via `WatchHttpAPI.findQcyDeviceList` (POST `product/findProductList`). The response `data.product` is a **URL to a zip**. The app downloads it, extracts it (password in `WatchHttpAPI.java` around line 506, not reproduced here), and copies the first file to the cache. Top-level keys: `earphones`, `wactchInfos`, `speaker`, `accessory`.

Entry keys read by `Devicebind.setInfoFromJson`: `title` (display name), `subTitle`, `vendorID`, `bluetoothVer` (bitfield: value 3 shows "5.3" badge; bit 4 Hi-Res; bit 8 LDAC), `tagFlag` (1 = algorithm badge), `flageID`, `info`, `animation` (CSV), `step[{pic,describe,action}]`, `hasAnc`, `icon`, `leftImg`, `rightImg`, `boxImg`, `animifile`, `animationImgZip`, `colors[]` (Gson to `EarphoneColorBean`: `name,color,colorIndex,icon,leftImg,rightImg,boxImg,gifImg,animifile,animationImgZip,hide`), plus list-only `id`, `new`, `hide`, `hasSwitch`.

Gate: `ScanAllDeviceActivity.foundEarphone` only appends a device if `checkVendorID(vendorId, allEarphones|allSpeakers|allAccessorys)` matches. A rebuilt app should replace this with a hardcoded entry for 32882.

`scanDataList`, scan rows and the app's device images all come from these cloud URLs. The product images for 0x8072 are not embedded in the APK. **Unknown**: whether `colors` has more than one entry for 0x8072, so whether "Product color" appears.

#### 2.4 Rendering the Settings tab (`BTNFunctionInfoFragment`, `fragment_v2_buttoninfo`, `#setting_view_recylerview`)

`initBTNFunctionData()` builds a flat list, rendered by `ButtonFunctionRecyclerAdapter`. Rebuilt on events 69, 77 and on cmd 57 changes. Order:
1. `tKeyFuncJson` if layout 14 exists (viewType 10).
2. If `sdMode.event` exists: viewType 11 mode selector (`ModeName1`, `ModeName2`).
3. If the SD mode switch (cmd 57) == 1: header (viewType 0) plus SD key rows. Otherwise: header (viewType 0, only if rows exist) plus `getKEyFuncList(curDevice.checkSuport("000d"))` (old rows win if the device reports UUID 000D and old rows exist, otherwise new rows).
4. Local music row (type 106) only when SD mode is on.
5. `otherSettingJson`, in parse order. Switches are inserted into `otherSingleJson` at index 0, but the Settings tab uses `otherSettingJson`, so they keep parse order.
6. "More settings" row (`v2_earphonesetting_more`, internal `type=-4`, `moreArray`) which always exists. Its array contains `moreSingleJson` plus "Device information" (`controlpan_earphoneinfo`, `type=-2`) if the BLE MAC is valid.

viewType to row class (all in `v2ui/view/`):

| viewType | Class / layout | Behaviour |
|---|---|---|
| -1 | 8 px divider, colour `v2_backgroun` | |
| 0 | `view_item_buttonfunction_title` | Left/right earbud images with `LeftInfoView`/`RightInfoView` |
| 1 | `ButtonFunctionItemView` / `view_item_buttonfunction` | Gesture name, left and right values. Tap opens `KeyFunctionSelectActivity`. Toast `dialog_msg_single_tip` if a bud is missing |
| 2 | `SwitchInfoItemView` | Unused by parser |
| 3 | `SingleKVItemView` / `view_item_singlekv` | Icon, name, grey value, red dot, chevron, optional `desc`. Dispatch below |
| 4 | `ImageInfoItemView` | Not produced in practice |
| 5 | `SingleInfoItemView` | Title and message; type 301 opens fit test, `type=1` touchCheck opens `TouchCheckActivity` |
| 6 | `SingleSwitchItemView` | Title, `msg`, Switch; optional `alert` confirm |
| 7 | `SingleButtonItemView` | Action row (reset etc.) |
| 8 | `FindEarbudsItemView` / `view_item_findearbuds` | Opens `LocalMapActivity` |
| 9 | `POPStyleItemView` | The parser never assigns this. Reachable only if the JSON itself contains `viewType:9` in a path that isn't overwritten. Treat as dead |
| 10 | `MutiButtonFunctionView` / `view_mutibuttonfunction` | Up to 3 tabs (`keyName`), event rows |
| 11 | `ModeSelectItemView` / `view_item_modeselect` | Two-segment selector, writes cmd 57 = 0 or 1 |

`SingleKVItemView` dispatch (item `type`, requires BLE connected; otherwise dialog `v2_dialog_noconnect_title` with connect action):

| type | Target | Value text shown | Icon |
|---|---|---|---|
| 1 | `OTAActivity` | `V<version>` or `v2_newversion` with red dot | `v2ic_item_icon_upgrade` |
| 102 | `EarphonePowerManagerActivity` | `power_status_noopen` / `power_tip1` / `power_tip2` | `v2ic_item_icon_poweroff` |
| 103 | `ToneVolumeManagerActivity` | `itemName[value]` | `v2ic_item_icon_prompt_tone` |
| 104 | `InearConfigActivity` | `paidai_open`/`peidai_close` | `v2ic_item_icon_inear` |
| 105 | `LEDEffectActivity` | effect title, `watch_on`, or `txt_close` | `v2ic_item_icon_ledeffect` |
| 106 | `LocalMusicControlActivity` | | `v2ic_item_icon_localmusic` |
| 109 | `EarphoneAlarmActivity` | | `v2ic_item_icon_localmusic` |
| 110 | `CompactnessActivityEarphone` | | JSON `icon` URL |
| 112 / 113 / 114 | Game / PairPhone / HeadAction | `paidai_open`/`peidai_close` (value starts with 01) | JSON `icon` |
| 116 / 117 / 118 | Space / AIPicking / HearHealth | `itemName[value]` | JSON `icon` |
| 1000 | `SubItemListActivity` | `itemName[value]` | JSON `icon` |
| 1001 | `SubStringItemListActivity` | matched `itemName` | `v2ic_item_icon_voicetype` |

Switch icons by `cmdid`: 6 `v2ic_item_icon_inear`, 9 `v2ic_item_icon_game`, 13 `v2ic_item_icon_touchtest`, 16 `v2ic_item_icon_sleep`, 18 `v2ic_item_icon_statusled`, 42 `v2ic_item_icon_windanc`, default `v2ic_item_icon_touchtest`.

Switch guards: cmd 39 (AEQ) requires default EQ (`txt_def_eq_use`). Cmds 45 and 35 need both buds only if `(vendor & 0xF0) == 0x50`, which does not apply to 0x8072. Switch writes are also uploaded via `public/systemMode` (optional).

Row order is entirely cloud-defined. Values are read from a key-value cache in the BLE layer keyed `<bleMac>_SINGLEVALUE_<cmdid>`; updates arrive on events 35 and 106.

#### 2.5 Likely rows for 0x8072

From the product name and the strings in the APK, ANC modes and the Status page are expected. **Every row is Unknown until the JSON is captured.** Expected to verify:

| Feature | Likely layout | Confidence |
|---|---|---|
| ANC (Off, Noise cancel, Transparency) | 6, 7, 9 or 12 | High that one exists; which type is Unknown |
| EQ presets, custom EQ | 2 | High |
| Key functions | 14, 10 or 1 | High |
| Firmware (`manufacturers` 2 or 12) | 4 item 1 | High |
| Reset, Clear pairing | 4 items | High |
| Game mode | 4 item 203 or 112 | Medium |
| Find earbuds | 3 | Medium |
| In-ear (104), fit test (110/301), tone volume (103), power (102), pair phone (113), spatial (116), head action (114), hearing health (118), AI ANC (115), alarm (109), local music (106), LED (105) | | Unknown. Several need hardware the device may lack (LED, SD storage, head sensor) |

### 3. Status tab: DeviceStatusFragment (`fragment_v2_device_status`)

States (`refreshConnectStatus`):
- **Connected** (`showConnectedView`): `connect_layout`.
  - `cconnect_img_layout`: `left_device_imgview`, `right_device_imgview`, badges `hires_image`, `ldac_image`, `bluetooth_flagview2` ("5.3"), `algorithm_flagview2` (`algorithm`). `more_image_btn` (`v2ic_more`) shows if more than one colour exists, and opens the "Product color" picker.
  - `battery_layout`: Left (`v2_common_leftear`), Right (`v2_common_rightear`), Case (`v2_devicestatus_box`), each with `BatteryImageView`, `BatteryValueTextView`, `v2ic_aboutbattery` info icon. Case is hidden unless 1 to 100. A bud's percent text is hidden if not in 1 to 100.
  - Tap info icon: dialog `common_tip` + `battery_info_tip`.
  - `clear_info_layout`: dismissible notice from `user/cleantextNotice?modelId=` (`ClearInfoBean`), with `clear_ok_btn` to `CommonRichTextActivity`. Dismissal stored at `SPKEY_CLEAR_INFO + bleMac`.
  - `SDMusicControlView #music_control_view`: shown when cmd 55 (`CMDID_PLAY_MODE`) value == 2, the same condition that hides the floating music button.
- **Connecting**: `noconnect_layout` (`noconnect_device_img` shows the GIF `stepImg`), `connect_progress`, `MarqueeView` tips `v2_scan_tip1`/`v2_scan_tip2`.
- **Searching new** (`BluetoothDisplayService.isSelectNewEarphone`): same as connecting.
- **Disconnected**: `noconnect_text1` (`v2_devicestatus_connect` "Tap to connect"), `noconnect_text2` (device name), marquee `v2_scan_tip4`/`v2_scan_tip2`. Tap: `startSearchOrConnecting()` then `ShowBleTipActivity` (connection guide).

### 4. Sound tab: EQInfoFragment (`fragment_v2_eqinfo`, `MyScrollView`)

Sections top to bottom; each is hidden if its JSON is absent. `refreshEQShow` and `initEQPager` rerun on event 69/77.
1. `ModeItemSelectView #music_mode_select_view` (type 111).
2. `eq_layout`:
   - Title `eq` = JSON name or `v2_eqinfo_effect`. `select_eq` = `already_select` + name. `my_eq` (`v2_eqinfo_my_effect`).
   - `eqmode_selectgroup`: `eqmode_music_radio`, `eqmode_game_radio` (only if type 23 exists).
   - `EQItemPagerView #eq_itempager` (grid of 4 columns, tiles `itemview_eqinfo`; pages `(n-1)/4+1` if no other cards exist, otherwise one row). Lists JSON EQs plus user-saved EQs from LitePal (`SysEQSeted` where `index != 11 and (venId = 0 or venId = ?)`) plus an add/more tile (`equalizer_more`).
   - Market block (`eq_markets`, `eq_numbers`, `ItemPagerMarketView`): only when the locale is `zh` and total > 0. **Hidden for English; can be dropped.**
3. `voice_layout` (Timbre): hidden on failure or empty; from `cuetone/findAllEarphoneCuetones`; `select_timbre_layout` to `TimbreListActivity`.
4. `AIAncItemView #aianc_view` (type 115): `aianc_title`, `aianc_value`, `aianc_info_flag`, `aianc_info_text`, `aiscene_info_text`. Tap to `AIAncStatusActivity` if `actionList` exists. `aianc_flag` badge on the ANC card when enabled.
5. `ancmode_layout`: simple ANC (type 6, `ItemPagerView` tile cmd=`cmdid`) or level ANC (type 7) with `AncLevelView #anclavel_seek`.
6. `AncConstraintLayout #ancsense_layout` (type 9): `anc2_mode` title (`v2_eqinfo_ancscene`), `AncSensePagerView #ancsense_itempager` (4 tiles), then by `viewtype`:
   - 2: `anclavel_layout` with `voice_checkbox` (`v2_eqinfo_rengsheng` "Vocal enhancement") and `LevalSeekBar`. Seek value = `startcmdid + 1 + progress`, max `endcmdid - startcmdid - 1`.
   - 1: `AncSubSensePagerView #subAnc_itempager`.
   - 4: `RulerView #custom_ruler` with `tv_custom_name` from `levelNames[value]`, debounced 500 ms. Sent value = `(defaultcmd & 0xFFFF00) + value`.
   - `envinfo_layout`: environment adaptation switch (cmd 50) with `EnvAdaptationProgressBar`, when the mode has `envAdaptation`. Loading popup `anc_adapting`.
7. `ItemViewANCPercent #percentlavel_view` (type 11): tiles, `percent_seekbar`, `percent_textview`.
8. `ItemViewANCSencePercent #sencepercentlavel_view` (type 12).
9. `balance_layout` (type 8): title `channel_adjustment`, `balance_reset`, percent labels, `BalanceSeekBar` (default 50). Blocked with `dialog_single_tip` toast if one bud is absent.
10. `ModeItemSelectView #mode_item_select_view` (type 107).
11. `WhiteMusicControlView #music_control_view` (type 108).

ANC toasts and dialogs: `ota_noconnect` (not connected), `toast_fastanc` (`checkCanANCSet` rate limit), `alertMSG` shown once per SP flag. EQ blocked messages: `toast_exitgamemode`, `toast_close_anc`.

EQ tile tap, in `v2ui/view/eq/EQItemView`: selects and sends the EQ. A second tap on the custom tile:
- `cmdID == 11`: `CustomEQEdit2Activity` (hearing test).
- `customEQJson.useNewView == true`: `CustomEQNewDialog` (`dialog_eq_custom_new`).
- Otherwise: `CustomEQLayoutActivity`.

### 5. Sub-screens

Standard header unless noted: `layout_title` or `title_bar` with `back_img` (`v2ic_left`) and `title_tv`. "objJson" = the row JSON passed as an extra.

**EarphoneInfoActivity** (`activity_device_detail`), title `controlpan_earphoneinfo` "Device information". Reached from More settings or `earphone_icon`.
Top to bottom: `earphone_image_layout` (`btn_left_imgview`, `btn_right_imgview`; `btn_single_imgview` for non-TWS). Rows (`shape_underline`): `deviceinfo_id` "Product ID" (`product_id_text` = vendor ID int), `deviceinfo_name` "Model" (`product_name_text`), `deviceinfo_manufactor` "Manufacturer" (`manufactor_text`, literal "QCY"), `deviceinfo_mac` "MAC Address" (classic MAC), `deviceinfo_version` "Firmware version" (`V<version>`, hidden if version is 0.0.0.0), `product_color` "Product color" (`color_layout`, visible only with more than one `EarphoneColorBean`). Tap colour to open the picker. The screen shape in the request includes a "Product name" row; this layout has none, so treat that as a variant. Note that "Model" is bound to `getName()`.

**MoreEarphoneSettingActivity** (`activity_moreearphone_setting`): `ListView` of `SingleButtonItemView` from `JSONArray` extra (`moreArray`). Typical rows: Pair name (101), Reset to default, Clean pairing records, Device information. Reset flow: confirm dialog (title, msg, `button_ok`, `dialog_cancel`), send `cmd` to `character` (default `UUID_SETTING_V2`), wait 300 ms, resets local EQ/market state. For clear pairing: posts 84 and 82 only. Otherwise waits 2.5 s, then re-reads language, cmd 20, settings, EQ, keys, all read cmds. Blocks with `dialog_msg_single_tip` if a bud is missing.

**Product colour picker** (`DialogDeviceColorSelect`, bottom popup, `dialog_device_color_select`): title `dialog_title_colorselect` "Select device color", `close_imageview`, horizontal `content_recyclerview` of non-hidden colours. Tap applies images and flag, saves the device, posts event 1042.

**AIAncStatusActivity** (`activity_aianc_status`): `switch_layout` (`name_text`, `describe_text`, `item_switch`), `layout_status` (`home_aianc_status` "Earbud Status", chevron, status/scene text) to `AIAncConfigActivity`. Requires both buds (`anc_fail_notws`). Reads cmds 84, 85, 86.

**AIAncConfigActivity** (`activity_aianc_config`): title `home_aianc_params`, `save_img`. Sections: `home_aianc_state` (`rv_action`), `home_aianc_noise_lev` (`rv_noise`), `home_aianc_config` (`model_recycler`), `home_aianc_scene` (`tv_scene`, picker), `AncNoiseLevelSeekBar` with `home_aianc_lev0`/`home_aianc_lev1`, `btn_reset`. Preview: cmd 90 with op 1/2/3. Save: cmd 86, then `txt_save_success`. Reset: `txt_reset_success`. Bean: `AIAncConfigBean{cmdid,name,desc,actionList,sceneList,configs}`, `AIAncMode{name,describe,modelID,sceneID,levelID,minLevel,maxLevel,voiceCmdId,imgBlack,imgBlackCheck,imgWhite,imgWhiteCheck,items}`.

**AIAncSceneActivity**: declared in the manifest, no callers. Dead; skip.

**EffectListActivity** / **EffectDetailActivity** (`activity_effect_list_new`, `activity_effect_detail`): EQ market, reachable only from the zh-locale block. Paged `public/findSoundMarkets`, like, use. Exclude from the English rebuild.

**CustomEQLayoutActivity** (`activity_customeq`, `CustomEQLayout`, `v2view_customeq_layout`): transparent sheet. `EqViewV2` drag bands, `eqreset_btnview`, `eqsave_btnview`, `delete_btnview`, title `v2_eqinfo_customeqinfo`. Saves `SysEQSeted` locally by device.

**CustomEQNewDialog** (`dialog_eq_custom_new`): `EqViewMutilSet`, frequency and gain `EditText` with +/- buttons, `add_freq_btn`, `delete_freq_btn`, reset, save.

**CustomEQEdit2Activity** (`act_customeq_edit2`): personalised hearing test.
- Tip page (`eq_tip_layout`): `txt_eqedit_tip1` to `tip7`, start button `eqtest_btn` (`txt_eqedit_tip9`).
- Test: `cur_test_textview` (Left/Right), `earphone_imageview`, `EQTestProgressView`, `sound_tip_textview`, `unlisten_btn` (No), `listened_btn` (Yes). 8 bands per ear, 4 to 5 volumes each.
- Result: `EqViewCusomTest`, `retest_btn`, `use_btn`, `last_testdate_textview` (`txt_eqedit_lasttestdate`).
- Exit dialogs: `txt_customeq_exit_test`, `txt_customeq_exit_use`. Volume is forced to maximum during the test (the tip text states this). Uses cmd 69.
`CustomEQEditActivity` is in the manifest but not in the decompiled sources; only `Edit2` is used.

**TimbreListActivity** (`activity_timbre_list`): voice prompts. Header `beep_square`, `beep_square_tips`, list. Preview plays `auditionUrl`. Use: `VoiceOTAActivity2` with `OTAType`, `url`, `lanuageString`=`promptSign`, `ID`, `checkImage`, `imageList`. Needs cloud.

**VoiceOTAActivity2** (`activity_voice_ota`): `VoiceOTAPercentView`, `v2_voiceota_tip`, marquee; ends with `cuetone/useuserEarphoneCuetones`.

**KeyFunctionSelectActivity** (`activity_keyfunction_select`): translucent bottom card. Title = `keyName + name + device_function_select_title`. `funcs_listview` rows `item_keyfunction` (`title_textview`, `default_flage`, `checker_imageview`). Tap sends and uploads via `public/Keysetting` (optional). `EarphoneKey`: V1 uses `character` UUID; V2 (empty `character`) writes to `0000000D` bytes `[eventID, cmd]`.

**TouchCheckActivity** (`activity_touchcheck`): `touch_ceck_title`. Text from `touchTip`/`info`; `funcIDs` selects cards (`view_touchitem`); enters test mode (`CMDID_TESTMODE` 13 inferred). Exit dialog `createExitTouchTest`.

**CompactnessActivityEarphone** (`activity_compactness_earphone`): the in-use fit test for JSON-driven rows. Title `v2_compactness_title`, tip `v2_compactness_info`, play gifs, left and right images, `LeftInfoView`/`RightInfoView`, `left_result_text`/`right_result_text` (`txt_compactness_result0` to `3`), marquee `v2_compactness_tip1` to `3`, `tiehedu_btn`. Device-side test (results arrive over BLE); requests audio focus and plays `res/raw/compactness.m4a` through `MediaPlayer`. **CompactnessActivity** and **CompactnessActivity2** have no callers in `qcymall` code (grep empty) and use mic recording; skip.

**GameModeConfigActivity** (`activity_game_mode_config`): `name_text`, `item_switch`, `tip_textview` checkbox (`confTip`). Write cmd = `cmdid`, bytes `[enabled, checkbox]`.

**PairPhoneConfigActivity** (`activity_pair_phone_config`): recycler with 3 row types:
- View1: dual-connection master switch (`name`).
- View2: section headers (`status_connected`, `txt_phoneconfig_history`), with edit pencil.
- View3: phone row (`name_text`, `status_flag` / `view_connecting`, `iv_flag` `icon_phoneconfig_disconenct` or `icon_phoneconfig_delete`).
Actions `setPhoneBTAction(mac, 1 connect | 2 disconnect | 3 delete, phoneMac)`. Reads `cmdid`, 77, status 79. Popups `BottomConfirmPopup`: `txt_phoneconfig_restore`, `txt_phoneconfig_max`, fail messages `txt_phoneconfig_fail1`/`2`/`3`.

**HeadActionConfigActivity** (`activity_head_action_config`): `status_imageview` (`pic_act_face`), `status_textview`, `switch_layout`, `type_recycler` (action tabs), `content_recycler` (events; `item_headaction_func`), `help_btn` (`txt_headaction_tip`), `layout_twstip`. JSON: `actions[]` = `ActionConfigData{keyID,keyName,icon,keyImg,events[EventItemData{eventID,name,showTitle,helpTip,defaultFun,list[{cmd,name}]}]}`, `desc`. Popups `HeadActionFuncListPopup`, `HeadActionTestPopup` (`pop_headaction_test`, gif from `NetWorkImageView`). `res/raw/lottie_yaotou.json` and `lottie_diantou.json` exist but no `qcymall` source references them, so they are unverified. Reads cmds 80, 81.

**SpaceAudioActivity** (`activity_space_audio`): `iv_preview`, `rv_modelselect` grid (`item_space_model`), `tv_tip`, `btn_try` (`home_spaceaudio_try`/`tryend`). Bean: `SpaceAudioJson{cmdid,subItem[SpaceItemBean{index,name,describe,img,imgcheck,previewImg,mp3Url}]}`. Trial plays `mp3Url` via a player. Requires both buds.

**AIPickingActivity** (`activity_aipicking`): `switch_layout`, `rv_modelselect` of `item_powermanager`. Write `[switch, index]`. Value: high byte = selected index. `AIPickJson{cmdid,subItem[{index,name}]}`.

**HearHealthActivityActivity** (`activity_hearhealth`): `lowvolume_switch`, `time_switch`, `rv_modelselect`. Write `[lowVolume, timeSwitch, index...]` (exact encoding: BLE docs). Low 16 bits of value = selected index. `HearHealthJson{cmdid,subItem[{index,name}]}`.

**InearConfigActivity** (`activity_inear_config`): `inear_test_switch`, `music_control_layout` (bottom list `func_select` of `subItem[{name,cid}]`), `inear_anc_switch` (`ancMsg`), `sensitivity_layout` (`StepSeakBar`; `sensitivity.items[{name,cid}]`, `cmdID`, default `CMDID_INEAR_SENSITIVITY` 72). Reads and writes cmd 44.

**ToneVolumeManagerActivity** (`activity_powermanager`, list only): cmd 29 from `itemName{value:label}`. Selection writes the value; a sibling code path writes `[value, 0]`.

**EarphonePowerManagerActivity** (`activity_powermanager`): options `power_noopen` (65535), `power_15min`, `power_30min`, `power_60min`, `power_90min`, custom (0, via input dialog `power_customtime`, error `toast_power_inputeror`). `poweroff_btn` (`powermanager_off`) sends 0. Confirmation toast `toast_powerofftime`. Cmd 20.

**EarphoneAlarmActivity** (`act_schedule`, title `txt_alarm_clock`, right icon `ic_added2`): `SlideRecyclerView` of `item_alarm`, empty `no_record`. Swipe delete. Read cmd 63. Writes via `setAlarm(op, bean, 5)`: 1 add, 2 delete, 3 edit.

**EarphoneAddEditAlarmActivity** (`act_add_schedule`): `wv_hour`, `wv_minute`, `sb_schedule_type` (label `label`, input dialog, limit `txt_character_limit`), `sb_repeat` (`DialogAffairPopup` of weekdays; bit 0 = Sunday, `txt_only_once`, `txt_weekday`). Cancel / OK in header.

**LocalMusicControlActivity** (`activity_localmusic_controller`): `right_img` help, `right_img2` guide selector (`DialogLocalMusicGuidSelect`), `list_view` (`item_localmusic`), `SDMusicControlView`, `sync_btn` (`txt_sync_to_earphone`). Reads 58, 59. Replace slot via `DialogLocalMusicList`; sends over SPP with progress loading `update_info`. Applies only to SD-mode devices.

**LEDEffectActivity** (`activity_ledeffect`): `sw_led`, `content_recyclerview` of `itemview_ledeffect` (with colours and brightness). `DialogColorPicker`. Cmds 53, 54.

**SubItemListActivity** (`activity_subitem_list`): single-select list; writes hex-decoded key to `cmdid`. Toast `txt_no_sd`. **SubStringItemListActivity**: same for string keys.

**EditPairdnameActivity** (`activity_edit_pairname`): `nickname_edit`, `clear_password`, `tip_textview` (`pairname_tip`), `sysname_layout` (suggestions from `pairingName/findAllPairingNames`, `item_sys_pairname`), Save in header. `maxLength` default 32. Requires both buds.

**LocalMapActivity** (`activity_localmap`): find device. Google map (`GoogleMapFragment`), `info_layout` (`v2_location_findtitle`, `v2_location_tip`), `find_ear` play/stop (`play_voice`), back. Last location stored in SP `<mac>longitude` / `<mac>latitude`. First-time dialog `v2_dialog_location_title`. Fork B and the platform doc cover GPS.

**OTAActivity** (`activity_ota`), title `ota_title`. States:
- Loading: `loading_progress`, `ota_loading_tip`.
- New version: `ota_img`, `ota_info2` (`update_last`), `ota_info1` (`update_curent`), `describe_text`, `update_btn`.
- Updating: `CirclePercentView`, `updateing_persent`, marquee `v2_ota_tip1` to `3`.
- Latest: `update_cur_new`.
- Error: `v2pic_otafail`, `v2_ota_otafail`.
- Success: `v2pic_otasuccess`, `update_success`, `success_complete_btn`, `ota_success_backtimeout` countdown; optional `DialogViewOTASuccess` with `promptMessage`/`promptImg`.
Presenter by `OTAType`: 2 = `JLOTAPresenter` (classic), 12 = `JLBLEOTAPresenter` (BLE). If SPP fails under `JLOTAPresenter`, `onSPPConnectFail` switches to `JLBLEOTAPresenter` and retries (line ~719), so a type 2 device can end up on BLE OTA. `earphoneoOta/findEarphoneoOta` checks the version with `firmwareVersion`, `modelId`. Back during update shows dialog `ota_notback`. `uploadOTAStatus` is `public/forcedFirmwareUpgrade`.

**JLDFUOTAActivity** (`activity_ota`): recovery flow from DFU mode (the `dfuRecorverDialog` in `DeviceMainFragment`); takes `Devicebind`, `dfuMac`, `curVersion`.

**DeviceVersionOnlyActivity** (`activity_only_version`): only for OTA-only devices. Not applicable to 0x8072.

**BackgroundSettingActivityV2** (`activity_background_setting_v2`): step wizard for background running, battery optimisation, overlay. Reached from first launch and Settings. Text `backset_step1/2/3/5`, images `help_01/02/04`. Vendor-specific guidance; the rebuild only needs a single battery-optimisation prompt.

**EarphonePopupActivity** (`activity_earphone_popup`): `earphone_popup_setting`. `open_switch` (`user_closewindow`), `autoinfo_text`, `nopop_text`, `theme_layout` (`popup_theme`, `now_theme`) to `ThemeListV2Activity`. `AutoDialogActivity` picks "within one hour", "within a day", "never". SP: `SPKEY_SHOEWIND_TIME`, `SPKEY_SAVE_SHOW`. Controls the auto pop-up driven by `BluetoothDisplayService`/`BluetoothWindowActivity` overlay. Overlay pop-ups need `SYSTEM_ALERT_WINDOW`. Consider skipping.

**Theme** (pop-up window themes, not app themes):
- `ThemeListV2Activity` (`activity_theme_list_v2`): `custom_popwindow` title, current theme card (`theme_use_img`, `theme_use_name`, `theme_series_name`), `view_popup_tv`, `recycler_view` (`item_themev2`). Uses `HTTPApi.getAllThemeListV2(deviceName)`.
- `ThemeSelectedActivity` (`activity_theme_selected`): `bannerpager_view`, `use_tv`. `useTheme` calls `/earphoneTheme/useEarphoneTheme?themeId=`.
- `ThemeListActivity` (`activity_theme_list`): old version; `ThemeListActivity.class` has no callers found. Skip.
- `EarThemeUtils`: image URL helpers only.
Reached from `SettingActivity` and `EarphonePopupActivity`. Only affects the overlay popup; drop it if the overlay is dropped.

**HeadPhoneReviewActivity**, **SceneDescriptionActivity**, **DescriptionActivity**: Discover-tab content lists (`ContentFragment3`), server-driven, not device features. Treat under Discover (parent doc).

### 6. Add and connect

Entry: `add_image1`, `iv_add`, or `add_btn` to **ScanAllDeviceActivity** (`activity_scan_all_device`).
Layout: title `add_device`, `qrcode_iv`, `location_toolview`, `RippleShapeAnimationView2`, marquee `v2_scan_tip1/2/3`, `scan_rv` (horizontal/grid `item_scan_all_device`: `device_icon`, `name_tv`), `add_title` (`add_manully`), cards `add_watch_layout` (`add_your_watch`) and `add_earphone_layout` (`add_your_earphone` & speaker), `all_products_layout` (`all_products`).
- Timeout (handler 32): dialog `v2_dialog_noearphone_title` / `_tip`.
- `add_earphone_layout` opens **ScanEarPhoneActivity** (`activity_scan_earphone`, `scan_search_to_add`), which adds rows `item_autoscan` (`earphone_icon`, `item_title`, `item_connecttextview`: `common_connect` or `device_func_btn`) into `scanresult_linearlayout`.
- **ScanQCYEarphoneFragment** (`fragment_v2_scanqcyearphone`, `v2_scanearphone_addear`): same flow as a fragment pushed by event 67 (also has `earphonelist_img` to `V2EarphoneListActivity`). Dialog when Bluetooth is off.

Selecting a found device:
```
device = known ?? scanned
ELM.addDeviceToConnectingMap (if new)
ELM.addEarphone(device); ELM.setCurDevice(device)
post 93("",0,2); post 68
BluetoothDisplayService.noPopDevice=[device]; isSelectNewEarphone=true
BTManager.searchAndConnectBT(device,false); finish bind activities
```
So the app pairs classic BT plus BLE, then lands on Status showing "searching". `devicebind/add` upload is separate (optional).

**V2EarphoneListActivity** (`activity_v2_allearphone`, `v2_allearphone_select`): manual model list with search; unique by `title`, skipping `hide`. **V2ConnectEarphoneActivity** (`activity_v2_connectdevie`): guided connect with `connect_info1_text` (`v2_connectearphone_connect`), `connect_info2_text` (first `step.describe`), `connect_info3_text`; classic search; on no A2DP shows `ShowConnectBluetoothTipActivity`; dialogs `dialog_connect_fail`, `common_openbluetooth`. **Manual list is not needed for one device.**

**ShowBleTipActivity** (`activity_show_bletip`): bottom card `v2_bletip_title`, device gif, first step text, `close_imgview`. Auto-dismisses on connection.

**ShowConnectBluetoothTipActivity** (`activity_show_connectbluetooth`): `pic_connectbluetooth_tip`, `v2_connectbluetooth_tip`, buttons `v2_connectbluetooth_goto` (Bluetooth settings), `v2_connectbluetooth_know`.

`EarphoneListManager`: LitePal `Devicebind` ordered `updataTime DESC`; map keyed by BLE MAC; history list; current device via `SPManager.SPKEY_LASTUSEDEVICE`; virtual placeholder entry key `"virtual"`. `getCurDevice()` falls back to history[0]. `isVirtualDevice()` = empty classic MAC.

### 7. Cloud calls on earbud pages (for cloud-api.md)

| Call | Method and path | Used for | Needed for rebuild |
|---|---|---|---|
| Panel | POST form `product/findControlPanels` | UI config | One capture, then bundle |
| Products | POST `product/findProductList` (zip URL) | Names, images, colours | One capture, then bundle |
| OTA check | POST `earphoneoOta/findEarphoneoOta` | Firmware | Yes if OTA is kept |
| OTA result | GET `public/forcedFirmwareUpgrade` | Telemetry | No |
| Cue tones | GET `cuetone/findAllEarphoneCuetones`, `cuetone/useuserEarphoneCuetones` | Timbre | Optional |
| Sound market | GET `public/findSoundMarkets`; POST `public/useSoundMarket`, `public/updateUseSoundMarket`, `soundEffectLike/*` | zh only | No |
| Themes | `HTTPApi.getAllThemeList[V2]`, `/earphoneTheme/useEarphoneTheme` | Popup theme | No |
| Pair names | GET `pairingName/findAllPairingNames` | Suggestions | Optional |
| Notice | GET `user/cleantextNotice` | Banner | No |
| Telemetry | POST `public/systemMode`, `public/Keysetting`, `devicebind/add`, `devicebind/del` | Analytics/account | No |

Note: `SingleButtonItemView.useSoundMarket` dereferences `UserManager.getUserInfo()` during Reset. In the rebuild, Reset must not depend on a logged-in user.

### 8. Exclusions

Non-JieLi vendors and their code paths: Airoha (`manager/airoha`, `ota/airoha`), BES (`ota/besota`), QCC (`ota/qcc`), RTK (`ota/rtk`), WQ (`ota/wq`), T5 (`ota/t5`), Actions (`ota/actsota`), FOTA (`ota/fota`), `ZRDeviceImpl`, `isH2`, `isHQ3710`, vendor IDs 19777, 19778, 19784, 776. Also speakers, accessories, `DeviceVersionOnlyActivity`, `CompactnessActivity`, `CompactnessActivity2`, `ThemeListActivity`, `AIAncSceneActivity`, `CustomEQEditActivity`.

STATUS: COMPLETE
