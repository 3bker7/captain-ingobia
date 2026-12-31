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

## Free direct-download release APK (no Play fee)

The repository now contains a real Capacitor 8 Android project (`android/`),
package `com.captainingobia.app`, minSdk 24, compile/target SDK 36. The
direct-download APK is a release-signed build for distribution outside Google
Play; it is **not** a Play release build and must not be described as one.

Prerequisites: Node 22+, JDK 21, and Android command-line tools. In this
workspace the SDK can live at `~/workspace/.android-sdk` with
`cmdline-tools/latest/bin/sdkmanager`.

```bash
npm install
npm run android:apk
```

Before any SDK work or Capacitor sync, `scripts/build-android-apk.sh` runs
`scripts/check-android-google-services.mjs`. A release build fails if
`android/app/google-services.json` is missing, is not valid JSON, or has no
Android client for `com.captainingobia.app`; the checker never prints values
from the file. Direct Gradle release tasks enforce the same gate in
`android/app/build.gradle`, while a debug build may still proceed without
Firebase config (with push unavailable).

`scripts/build-android-apk.sh` accepts SDK licences, installs platform-tools,
Android 36 platform and build-tools 36.0.0, runs `npm run build:web` so the
APK shell loads the same hashed minified assets as Pages, syncs `public/`, and
runs `./gradlew assembleRelease`. Before any of that it refuses to build
unless the Gradle `versionCode` is strictly greater than
`publishedVersionCode` in `android/release-baseline.json`, which also pins
the approved release signer certificate SHA-256 (public fingerprint). The
built APK is staged outside `public/` and verified first — `apksigner`
signature, no `Android Debug` certificate, signer matching the pin, `aapt`
package/version matching Gradle, and `versionCode` increasing over both the
baseline and the APK it would replace. Only then is it installed atomically
(temp file + rename) to `public/download/captain-ingobia.apk` and
`docs/download/`, its SHA-256 written, and the baseline advanced. Any
failure leaves the previously published APK untouched. The script
temporarily moves any previous public APK out before Capacitor sync so an
old APK is never bundled inside the next one, and restores it on failure.

Release signing material stays outside Git in this workspace:
`~/workspace/.android-cache/ingobia-release.keystore` (alias
`captain-ingobia`, DN `CN=Captain Ingobia`) and
`~/workspace/.android-cache/ingobia-release-credentials.txt` (`chmod 600`).
Gradle reads `INGOBIA_RELEASE_KEYSTORE`,
`INGOBIA_RELEASE_STORE_PASSWORD`, `INGOBIA_RELEASE_KEY_ALIAS`, and
`INGOBIA_RELEASE_KEY_PASSWORD` from the environment, or the same names from
that credentials file (override its path with
`INGOBIA_RELEASE_CREDENTIALS_FILE`). Back up the keystore and credentials
encrypted; losing them prevents signed updates. Never commit or print them.

The baseline also records the published APK's size, Cairo date and
SHA-256; the build script advances all of them after a verified install,
and `npm run check:version` proves both APK copies, the `.sha256` file
and the install card's displayed version/size/date still match it. The
publish-manifest guard rejects any `.apk` outside `public/download/` and
`docs/download/`, so a stray debug build can never ship beside the
release. Users install it from the website download button, open the
downloaded file, and allow installs from their browser/file manager when
Android asks; the card explains the sideload warning and tells them to
stop if it calls the file harmful or the source differs — it never
promises no warning. Anyone
who installed an earlier debug-signed Captain Ingobia APK must uninstall that
old app first, because Android will not upgrade across signing certificates;
then install the release APK. Keep the PWA/web version available for iPhone
and for anyone who does not want a direct APK, and keep `versionCode`
increasing for every release build.

## Notifications in the APK

Installed plugins: `@capacitor/push-notifications`,
`@capacitor/local-notifications`, and `@capacitor/app`.
`public/native-notifications.js` is inert on web. In the APK it creates
five separable channels, one per category — `ingobia_orders` (order
updates, high priority), `ingobia_support`, `ingobia_account`,
`ingobia_rewards` and `ingobia_marketing` (rewards/marketing at lower,
non-sounding importance, no vibration) — so silencing support, rewards
or marketing on the device never silences orders or account/security
updates; the FCM sender (Node and Worker) picks the same channel from
the notification category and only orders travel at high priority.
A push received while the app is visibly open shows only the in-app
toast/refresh, never a second sounding system notification. It asks the single Android notification permission only
after the user taps «تفعيل الإشعارات» (denial shows the exact Settings
path and a retry button), registers the FCM token with
`POST /api/me/push-devices`, shows foreground pushes as local notifications,
and opens «طلباتي» on tap. Push text is always generic with Android
`visibility=PRIVATE` / channel `VISIBILITY_PRIVATE` (0); sensitive details
stay in the authenticated in-app inbox. The bridge re-registers the same
FCM token when the signed-in account changes (`ingobia:auth-changed`) and
unregisters it before logout. A failed device registration does not retry on
a fixed interval: it backs off 1 → 5 → 15 → 30 minutes (capped at 30),
honors a longer server `Retry-After`, and only a different account or FCM
token may try immediately, so an outage cannot burn the registration quota.
Foreground receipt dispatches `ingobia:push-received`; `public/app.js`
listens, coalesces bursts, and refreshes the authenticated notification
inbox/unread count immediately. Foreground alerts are immediate
(`isExactNotification:false`) and nothing is scheduled for later, so the
manifest removes the local-notifications plugin's `SCHEDULE_EXACT_ALARM`
and `RECEIVE_BOOT_COMPLETED` from the merged manifest. Android manifest
includes `POST_NOTIFICATIONS`, vibration, FCM default
icon/color/channel metadata.

FCM still needs the real Firebase Android app file and a server sender
credential. The code side is ready: Capacitor Push/Local Notifications,
`POST /api/me/push-devices`, the D1/SQLite `notification_deliveries` outbox,
an FCM HTTP v1 sender in Node and the production Worker, and a one-minute
Worker Cron trigger in `worker/wrangler.toml`. Do not claim push is live
until the steps below finish and a real device receives a test notification.

### Exact activation checklist

1. Firebase Console → project **`captain-ingobia`** → Project settings →
   **Your apps** → **Add app** → Android.
2. Android package name: **`com.captainingobia.app`**. App nickname can be
   `Captain Ingobia Android`.
3. Register both signing fingerprints in Firebase: the old debug SHA-1
   `AC:F0:7E:A1:77:DD:6E:91:2C:B1:B1:E0:BC:02:01:23:B6:F7:2F:B9` for any
   remaining debug installs, and the release certificate SHA-1/SHA-256 from
   `apksigner verify --print-certs` for the current direct APK and future
   native Google sign-in. Add release fingerprints; do not replace the debug
   fingerprint while debug installs may still exist.
4. Download the generated **`google-services.json`** from that Android app.
   Verify locally, without printing secrets, that its project number is
   `790278270089`, project ID is `captain-ingobia`, and its Android client
   package is `com.captainingobia.app`. Never reuse the web config or a file
   from another Firebase project.
5. Place it at **`android/app/google-services.json`**. The existing root
   `android/build.gradle` already declares Google Services plugin `4.4.4`.
   `android/app/build.gradle` applies it only for a valid file containing
   `com.captainingobia.app`, and every Gradle release task fails if the file
   is missing, malformed, or package-mismatched. The file is gitignored in
   this repository; keep a private backup with the signing-key backup. It is
   client configuration, not the server private key.
6. Increment `versionCode` (and `versionName` when appropriate) in
   `android/app/build.gradle`, then rebuild with `npm run android:apk`.
   Confirm the build log no longer says the Google Services plugin was not
   applied, verify the APK with the script's `apksigner`/`aapt` output, and
   test it on a real Android phone. Release builds upgrade earlier release
   builds; a phone with the old debug-signed APK must uninstall it first.
7. In Firebase Project settings → **Cloud Messaging**, confirm
   **Firebase Cloud Messaging API (V1)** is enabled for `captain-ingobia`.
8. Create a dedicated sender service account in Google Cloud project
   `captain-ingobia`, grant only **Firebase Cloud Messaging API Admin**
   (`roles/firebasecloudmessaging.admin`), and create one JSON key for it.
   Prefer this least-privilege account over the broad Firebase Admin SDK
   service account. Treat the downloaded JSON as a server secret.
9. From that JSON, put only these values in Cloudflare Worker secrets for
   `captain-ingobia-api` (dashboard **Settings → Variables and Secrets**, or
   interactive `wrangler secret put` from `worker/`):
   - `FCM_SERVICE_ACCOUNT_EMAIL` = JSON `client_email`
   - `FCM_SERVICE_ACCOUNT_PRIVATE_KEY` = JSON `private_key` (preserve its
     newlines; escaped `\n` is also accepted by the sender)
   `FCM_PROJECT_ID=captain-ingobia` is already a non-secret Worker var in
   `worker/wrangler.toml`. Never put the service-account JSON/private key in
   Git, the APK, `google-services.json`, the website, chat, or screenshots.
10. Deploy the Worker once so the FCM sender and Cron trigger are active,
    then check `GET /api/config`: `providers.push.configured=true`,
    `adapterImplemented=true`, and `mode=fcm_http_v1`. This proves only
    configuration, not delivery.
11. On the real phone: sign in, tap **«تفعيل الإشعارات»**, allow Android
    notification permission, confirm a `push_devices` row becomes active,
    trigger a real order/offer notification, and verify foreground,
    background, killed-app, tap-to-orders, token refresh, and logout/account
    switch behavior. Check `notification_deliveries` moves
    `pending_provider → sent` with a provider message ID. An `UNREGISTERED`
    response must move it to `invalid_token` and disable that device.
12. Delete the downloaded service-account JSON from the workstation after
    the secrets are stored, keep an encrypted recovery copy only if required,
    and rotate/revoke the key immediately if it is ever exposed.

Without the real `google-services.json`, a debug APK can still install and
in-app notifications work, but remote FCM registration may fail and the app
says notifications are still being prepared instead of pretending they are
active. A release APK is not produced at all until the correct Firebase
Android config is present.
