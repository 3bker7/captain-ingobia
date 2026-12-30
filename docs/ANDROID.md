# Android readiness — كابتن انجوبيا

The web app is the source UI. Capacitor packages `public/`; it must call the
production HTTPS Worker API. `public/api-config.js` already selects that API
inside a native shell. No server secret, Firebase service-account key, payment
key, or admin password may be embedded in the Android bundle.

## One-time setup (requires a development machine)

```bash
npm install @capacitor/core @capacitor/cli @capacitor/android
npm install @capacitor/splash-screen @capacitor/keyboard
npx cap add android
npx cap sync android
npx cap open android
```

The generated `android/` directory is committed so the direct-download APK is
reproducible; build outputs, `local.properties`, keystores, and
`android/app/google-services.json` stay gitignored.

## Required native decisions before release

- **Google sign-in:** Firebase web popup/redirect is not a reliable native
  Android flow. Add a native Google/Firebase Auth plugin, register the Android
  package and SHA-1/SHA-256 fingerprints in Firebase, then exchange the ID
  token with the existing `POST /api/auth/google`. The backend verification
  remains unchanged.
- **Location:** request foreground location only when the user taps a location
  action. Do not request background location for the current order flow.
  Keep manual address entry available after denial.
- **Camera/photos:** request only for captain invoice upload. Prefer the
  system photo picker where possible; validate image type/size server-side.
- **Notifications:** FCM requires the Android Firebase app, notification
  permission flow, device-token registration endpoint, token rotation/removal,
  and server credentials stored only in the backend secret store.
- **Deep links:** verify `ingobia.pages.dev` App Links and handle legal/order
  routes without exposing session tokens in URLs.
- **Network:** HTTPS only, `cleartext=false`, mixed content disabled, WebView
  debugging disabled in release builds.
- **Back button:** map Android back to the in-app step/view history before
  exiting; preserve an unsent order draft.
- **Accessibility:** test TalkBack, font scaling, RTL, dark/light themes,
  small screens, keyboard overlap, and 44px touch targets.

## Signing and Play release

- Create the upload keystore outside Git; back it up encrypted with its
  passwords in a password manager. Never commit `.jks`, `.keystore`, passwords,
  or Play service-account JSON.
- Use Play App Signing, internal testing first, then closed testing.
- Increment `versionCode` for every upload and keep `versionName` aligned with
  the web/API `APP_VERSION` where practical.
- Complete Play Data Safety, privacy policy URL, account-deletion process,
  target API level, permissions declarations, and content rating truthfully.
- Passenger-ride operation still needs Egyptian licensing, insurance, and
  driver/vehicle verification before commercial launch.

## Release test matrix

Test customer, captain, and admin flows on a low-end Android device and a
current device: install/upgrade, Google sign-in, location denial/allow,
invoice photo, offline draft, reconnect, push (once implemented), order
negotiation, وصلني safety rules, logout/session expiry, and Arabic RTL.

## Free direct-download debug APK (no Play fee)

The repository now contains a real Capacitor 8 Android project (`android/`),
package `com.captainingobia.app`, minSdk 24, compile/target SDK 36. This is
for direct testing/distribution outside Google Play; it is **not** a Play
release build and must not be described as one.

Prerequisites: Node 22+, JDK 21, and Android command-line tools. In this
workspace the SDK can live at `~/workspace/.android-sdk` with
`cmdline-tools/latest/bin/sdkmanager`.

```bash
npm install
npm run android:apk
```

`scripts/build-android-apk.sh` accepts SDK licences, installs platform-tools,
Android 36 platform and build-tools 36.0.0, syncs `public/`, runs
`./gradlew assembleDebug`, copies the signed debug APK to
`public/download/captain-ingobia.apk` (and `docs/download/`), writes its
SHA-256, and verifies it with `apksigner` and `aapt`. The script temporarily
moves any previous public APK out before Capacitor sync so an old APK is
never bundled inside the next one.

Users install it from the website download button, open the downloaded file,
and allow installs from their browser/file manager when Android asks. Keep
the PWA/web version available for iPhone and for anyone who does not want a
direct APK. A debug APK is signed with the local debug key; changing that key
later requires uninstall/reinstall for testers, so every direct-download
build must reuse the same debug keystore kept outside Git (in this workspace:
`~/workspace/.android-cache/ingobia-debug.keystore`, certificate SHA-1
`AC:F0:7E:A1:77:DD:6E:91:2C:B1:B1:E0:BC:02:01:23:B6:F7:2F:B9` — use this
fingerprint when registering the Android app in Firebase). Back that keystore
up encrypted. Before public scale, create a real release keystore outside
Git, back it up encrypted, build a signed release APK/AAB, and keep
versionCode increasing.

## Notifications in the APK

Installed plugins: `@capacitor/push-notifications`,
`@capacitor/local-notifications`, and `@capacitor/app`.
`public/native-notifications.js` is inert on web. In the APK it creates the
`ingobia_orders` channel, asks permission only after the user taps
«تفعيل الإشعارات», registers the FCM token with
`POST /api/me/push-devices`, shows foreground pushes as local notifications,
and opens «طلباتي» on tap. Android manifest includes
`POST_NOTIFICATIONS`, vibration, FCM default icon/color/channel metadata.

FCM still needs the real Firebase Android app file:

1. Firebase Console → project `captain-ingobia` → Add app → Android.
2. Package name: `com.captainingobia.app`.
3. Download `google-services.json`.
4. Put it at `android/app/google-services.json` (gitignored here; it is
   client configuration, not a server secret, but do not invent or reuse a
   file from another project).
5. Rebuild with `npm run android:apk`.
6. Configure the backend FCM HTTP v1 sender with the Firebase project ID and
   a service-account credential in the server secret store only. Never put
   the service-account private key in the APK, website, or Git.

Without step 4, the APK still installs and in-app notifications work, but
remote FCM registration may fail; the app says notifications are still being
prepared instead of pretending they are active.
