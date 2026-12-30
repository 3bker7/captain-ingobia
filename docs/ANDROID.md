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

The generated `android/` directory is intentionally gitignored in the current
web-first phase. Before a store release, decide whether to commit the native
project (recommended once native plugins/permissions diverge) and remove that
ignore rule deliberately.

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
