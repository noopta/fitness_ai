# Companion engine: device checklist

None of this has been run. The code is wired on the build branch (see "Building the phone module"); the checks need a native build on real phones. Do it on a real iPhone and a real Android phone before any user outside the founder accounts is set to live. Record the date, build number and result next to each item.

## Before starting

1. The backend is deployed with the companion schema, and the test account is in `COMPANION_LIVE_USERS`.
2. The test account is on a paid tier, has "only when I write" off, and is outside quiet hours.

## Gate 0: push works at all

Steps 1 to 3 need only the current build.

1. Send a companion message to the test account (log a meal with a large protein gap in the evening, or wait for the 17:00 boundary). The Ask card appears in chat within about 5 minutes.
2. With the app in the background, the push arrives. Its text is exactly "Your coach has a quick question for you."
3. Tapping the push opens the chat at the card. Tapping the card's primary reply sends that reply and the coach answers in context.
4. Answer "not now". No further message on that topic arrives that day.
5. Mute the topic. Check `/api/admin/companion/runs` shows the outcome as muted.

## Building the phone module

The wiring is done on branch `build/companion-signals-2026-12` (not merged, never built, never run on a device):

- `expo-location`, `expo-task-manager` and `expo-calendar` are in `mobileAlt/package.json` at their Expo SDK 55 versions, with the lockfile updated.
- `app.json` has the location and calendar plugins and permission texts, the iOS `location` background mode, and the Android location and calendar permissions. The HealthKit background entitlement was already there.
- `index.js` defines the geofence task at start-up. The v2 layout starts the signals (`useCompanionSignals`) only for accounts the engine is on for; the server says so in `features.companion` of `/auth/me`.
- Preferences has a "When Anakin checks in" section (`CompanionRows`) with the four switches and "save where I am as gym, home or work". Each switch that needs a system permission explains why in an alert first. This is the plain version for testing; the redesigned onboarding can call the same helpers (`requestLocationAlways`, `requestCalendar`, `saveHere`).
- The runtime version was not changed. The three packages are listed as `jsGuarded` in `native-deps.json`: the code loads each inside try/catch and does nothing on a binary without it, the same way HealthKit was shipped. So merging this branch sends harmless JavaScript to installed apps over the air, and the features appear only in a new build.

First build: iOS build 177 (4.1.0, internal distribution, EAS profile `companion`, update channel `companion-beta`, production API), built 2026-12-07 from this branch. It installs only on the device registered on the ad hoc profile (an iPhone 11). Nothing in the sections below has been run on it yet. No Android build exists.

Still to do, in order:

1. Review the permission texts in `app.json` and the alert texts in `CompanionRows.tsx`. Privacy policy and store listing text for background location and calendar access must be approved first. Apple reviews "Always" location closely.
2. Build with EAS in the cloud from a checkout that has `node_modules` (never on the EC2 box, never from `main`'s `mobileAlt`): `eas build --platform ios --profile production`, then Android. The signing profile needs no new entitlement for location or calendar.
3. Install the build on a real iPhone and a real Android phone signed in to an account in `COMPANION_SHADOW_USERS` or `COMPANION_LIVE_USERS`, and run the sections below.

## Location

1. The permission prompt appears only from a screen that explains why, never at launch.
2. Grant "Always". Save a gym. Walk or drive in: within a few minutes a `place_transition` event is recorded (check the admin runs list).
3. Enter and leave within 3 minutes: no model run happens (the two cancel out).
4. Force-quit the app, then cross the boundary: the event still arrives (iOS relaunches the app for region events; Android depends on the manufacturer).
5. Reduce the permission to "While Using" in system settings, open the app: monitoring stops, the switch shows off, no prompt appears.
6. Airplane mode while crossing, then reconnect within 30 minutes: the crossing is sent. After 30 minutes it is dropped.
7. Inspect the request: it carries a place id, a direction and a time. No coordinates.
8. Turn the location switch off in the app: saved-place events stop and recorded crossings are deleted.
9. Battery: a day with three saved places shows no unusual drain in the system battery screen.

## Calendar

1. Grant access. A sync sends busy windows for the next 48 hours.
2. Inspect the request: start, end, busy or free, and one of `work`, `travel`, `social`, `appointment`, `workout`, `other`. No titles, people or notes.
3. All-day events and events marked free are not sent.
4. Revoke access in system settings, open the app: the switch shows off and the stored windows are deleted.

## Apple Health in the background

1. Finish a workout on the watch with the app closed. A `wearable_sync` event arrives within about 15 minutes without opening the app.
2. If it does not, check the method names in `enableWorkoutBackgroundDelivery` against the installed HealthKit library; they were written from documentation.
3. Low Power Mode: delivery may be late or skipped. Confirm nothing breaks; the next foreground sync catches up.

## Android

1. Repeat Location items 2 to 6. On Samsung, Xiaomi and OnePlus phones, check with battery optimisation on and off.
2. Notification channel: the companion push uses the existing coach channel and respects its setting.
3. Android 14 and later: the background location prompt is a separate step in system settings; the explaining screen says so.

## Timing and limits

1. No message between the user's quiet hours, including after changing time zone on the phone.
2. No more than 3 messages in a local day across the morning read and the engine together.
3. While typing in chat, no companion message arrives; it is deferred or dropped.
4. A message about a place that closes soon does not arrive after the closing time.

## Sign-off

| Item | iOS (build, date) | Android (build, date) |
| --- | --- | --- |
| Gate 0 | | |
| Location | | |
| Calendar | | |
| Apple Health background | | n/a |
| Timing and limits | | |
