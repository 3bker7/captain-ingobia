#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# Fail before SDK work, Capacitor sync, or signing if the gitignored
# Firebase Android config is missing, malformed, or for another package.
# The checker prints no values from the file.
node scripts/check-android-google-services.mjs

# Release identity gate, also before any SDK work: the next APK must carry
# a versionCode strictly greater than the last published one recorded in
# android/release-baseline.json, and that file pins the approved release
# signer certificate (public fingerprint only). Rebuilding the same
# versionCode over the published APK is refused here, not discovered by
# users whose phones reject the "update".
BASELINE_FILE="android/release-baseline.json"
test -f "$BASELINE_FILE" || { echo "Missing $BASELINE_FILE (published versionCode + signer pin)" >&2; exit 1; }
read -r BASELINE_APP_ID BASELINE_VERSION_CODE BASELINE_CERT_SHA256 <<EOF
$(node -e "
const b = require('./android/release-baseline.json');
if (!/^[0-9a-f]{64}$/.test(b.signerCertificateSha256 || '')) process.exit(2);
if (!Number.isInteger(b.publishedVersionCode) || b.publishedVersionCode < 1) process.exit(3);
console.log(b.applicationId, b.publishedVersionCode, b.signerCertificateSha256);
")
EOF
GRADLE_VERSION_CODE="$(sed -nE 's/^[[:space:]]*versionCode[[:space:]]+([0-9]+).*/\1/p' android/app/build.gradle | head -1)"
GRADLE_VERSION_NAME="$(sed -nE 's/^[[:space:]]*versionName[[:space:]]+\"([^\"]+)\".*/\1/p' android/app/build.gradle | head -1)"
test -n "$GRADLE_VERSION_CODE" || { echo "versionCode not found in android/app/build.gradle" >&2; exit 1; }
if [ "$GRADLE_VERSION_CODE" -le "$BASELINE_VERSION_CODE" ]; then
  echo "Refusing to build: versionCode $GRADLE_VERSION_CODE is not greater than published $BASELINE_VERSION_CODE. Bump versionCode in android/app/build.gradle first." >&2
  exit 1
fi

export ANDROID_HOME="${ANDROID_HOME:-$HOME/workspace/.android-sdk}"
export ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-$ANDROID_HOME}"
if [ -z "${JAVA_HOME:-}" ] && [ -d "$HOME/workspace/.android-tools/jdk-21" ]; then
  export JAVA_HOME="$HOME/workspace/.android-tools/jdk-21"
elif [ -z "${JAVA_HOME:-}" ] && [ -d /usr/lib/jvm/java-21-openjdk-amd64 ]; then
  export JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64
fi
export GRADLE_OPTS="${GRADLE_OPTS:--XX:MaxMetaspaceSize=384m -XX:+HeapDumpOnOutOfMemoryError -Xms256m -Xmx512m -Dfile.encoding=UTF-8 -Duser.country=US -Duser.language=en -Duser.variant}"
export PATH="${JAVA_HOME:+$JAVA_HOME/bin:}$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH"

command -v java >/dev/null || { echo "JDK 21 is required" >&2; exit 1; }
command -v sdkmanager >/dev/null || { echo "Android command-line tools are required in $ANDROID_HOME" >&2; exit 1; }

SDK_PROXY_ARGS=()
if [ -n "${https_proxy:-${HTTPS_PROXY:-}}" ]; then
  PROXY_URL="${https_proxy:-$HTTPS_PROXY}"
  PROXY_HOST="$(printf '%s' "$PROXY_URL" | sed -E 's#^[a-z]+://([^/@]+@)?([^:/]+).*#\2#')"
  PROXY_PORT="$(printf '%s' "$PROXY_URL" | sed -nE 's#^[a-z]+://([^/@]+@)?[^:/]+:([0-9]+).*#\2#p')"
  if [ -n "$PROXY_HOST" ] && [ -n "$PROXY_PORT" ]; then
    SDK_PROXY_ARGS=()
    PROXY_USER="$(printf '%s' "$PROXY_URL" | sed -nE 's#^[a-z]+://([^:/@]+)(:[^/@]*)?@.*#\1#p')"
    PROXY_PASS="$(printf '%s' "$PROXY_URL" | sed -nE 's#^[a-z]+://[^:/@]+:([^/@]*)@.*#\1#p')"
    JAVA_PROXY_OPTS="-Dhttp.proxyHost=$PROXY_HOST -Dhttp.proxyPort=$PROXY_PORT -Dhttps.proxyHost=$PROXY_HOST -Dhttps.proxyPort=$PROXY_PORT -Djdk.http.auth.tunneling.disabledSchemes= -Djdk.http.auth.proxying.disabledSchemes="
    if [ -n "$PROXY_USER" ]; then JAVA_PROXY_OPTS="$JAVA_PROXY_OPTS -Dhttp.proxyUser=$PROXY_USER -Dhttps.proxyUser=$PROXY_USER"; fi
    if [ -n "$PROXY_PASS" ]; then JAVA_PROXY_OPTS="$JAVA_PROXY_OPTS -Dhttp.proxyPassword=$PROXY_PASS -Dhttps.proxyPassword=$PROXY_PASS"; fi
    export SDKMANAGER_OPTS="${SDKMANAGER_OPTS:-} $JAVA_PROXY_OPTS"
    export GRADLE_USER_HOME="${GRADLE_USER_HOME:-$HOME/workspace/.gradle-home}"
    mkdir -p "$GRADLE_USER_HOME"
    umask 077
    {
      printf 'systemProp.http.proxyHost=%s\n' "$PROXY_HOST"
      printf 'systemProp.http.proxyPort=%s\n' "$PROXY_PORT"
      printf 'systemProp.https.proxyHost=%s\n' "$PROXY_HOST"
      printf 'systemProp.https.proxyPort=%s\n' "$PROXY_PORT"
      if [ -n "$PROXY_USER" ]; then
        printf 'systemProp.http.proxyUser=%s\n' "$PROXY_USER"
        printf 'systemProp.https.proxyUser=%s\n' "$PROXY_USER"
      fi
      if [ -n "$PROXY_PASS" ]; then
        printf 'systemProp.http.proxyPassword=%s\n' "$PROXY_PASS"
        printf 'systemProp.https.proxyPassword=%s\n' "$PROXY_PASS"
      fi
    } > "$GRADLE_USER_HOME/gradle.properties"
  fi
fi
if [ ! -f "$ANDROID_HOME/platforms/android-36/android.jar" ] || [ ! -x "$ANDROID_HOME/build-tools/36.0.0/aapt2" ] || [ ! -x "$ANDROID_HOME/platform-tools/adb" ]; then
  yes | sdkmanager --sdk_root="$ANDROID_HOME" "${SDK_PROXY_ARGS[@]}" --licenses >/dev/null || true
  sdkmanager --sdk_root="$ANDROID_HOME" "${SDK_PROXY_ARGS[@]}" \
    "platform-tools" \
    "platforms;android-36" \
    "build-tools;36.0.0"
fi

# The downloadable APK lives under public/, which Capacitor copies into the
# app. Move any previous APK out before sync so builds never nest old APKs.
APK_PUBLIC="public/download/captain-ingobia.apk"
APK_BACKUP=""
if [ -f "$APK_PUBLIC" ]; then
  APK_BACKUP="$(mktemp /tmp/captain-ingobia-previous.XXXXXX.apk)"
  mv "$APK_PUBLIC" "$APK_BACKUP"
fi
APK_STAGED=""
APK_INSTALL_TMP=""
restore_previous() {
  # Any failure before the verified install below must leave the
  # previously published APK exactly where it was.
  if [ -n "$APK_STAGED" ]; then rm -f "$APK_STAGED"; fi
  if [ -n "$APK_INSTALL_TMP" ]; then rm -f "$APK_INSTALL_TMP"; fi
  if [ -n "$APK_BACKUP" ] && [ -f "$APK_BACKUP" ] && [ ! -f "$APK_PUBLIC" ]; then
    mkdir -p public/download
    mv "$APK_BACKUP" "$APK_PUBLIC"
  fi
}
APK_PUBLISHED=0
restore_on_failure() {
  if [ "$APK_PUBLISHED" != "1" ]; then restore_previous; fi
}
# EXIT (not only ERR): explicit `exit 1` refusals must also restore.
trap restore_on_failure EXIT INT TERM

npm run build:web
npx cap sync android
printf 'sdk.dir=%s\n' "$ANDROID_HOME" > android/local.properties

RELEASE_KEYSTORE="${INGOBIA_RELEASE_KEYSTORE:-$HOME/workspace/.android-cache/ingobia-release.keystore}"
RELEASE_CREDENTIALS="${INGOBIA_RELEASE_CREDENTIALS_FILE:-$HOME/workspace/.android-cache/ingobia-release-credentials.txt}"
if [ ! -f "$RELEASE_KEYSTORE" ]; then
  echo "Release keystore not found outside Git: $RELEASE_KEYSTORE" >&2
  exit 1
fi
if [ -z "${INGOBIA_RELEASE_STORE_PASSWORD:-}" ] && [ ! -f "$RELEASE_CREDENTIALS" ]; then
  echo "Release signing credentials not found. Set INGOBIA_RELEASE_* env vars or create $RELEASE_CREDENTIALS (chmod 600)." >&2
  exit 1
fi

cd android
GRADLE_ARGS=(--no-daemon)
if [ "${INGOBIA_GRADLE_OFFLINE:-}" = "1" ]; then
  GRADLE_ARGS+=(--offline)
  if [ -f "$HOME/workspace/.android-cache/local-repo.init.gradle" ]; then
    GRADLE_ARGS+=(-I "$HOME/workspace/.android-cache/local-repo.init.gradle")
  fi
fi
if [ -x "$HOME/workspace/.android-tools/gradle-8.14.3/bin/gradle" ]; then
  "$HOME/workspace/.android-tools/gradle-8.14.3/bin/gradle" "${GRADLE_ARGS[@]}" assembleRelease
else
  ./gradlew "${GRADLE_ARGS[@]}" assembleRelease
fi
cd "$ROOT"

SOURCE_APK="android/app/build/outputs/apk/release/app-release.apk"
test -s "$SOURCE_APK"

# Verify the staged copy first. The published APK (public/ + docs/) is
# replaced only after signature, signer pin, package, and versionCode
# increase all pass; a failed check leaves the previous APK untouched
# (restore_previous) instead of a broken download.
APK_STAGED="$(mktemp /tmp/captain-ingobia-staged.XXXXXX.apk)"
cp "$SOURCE_APK" "$APK_STAGED"

SIGNER_OUTPUT="$("$ANDROID_HOME/build-tools/36.0.0/apksigner" verify --verbose --print-certs "$APK_STAGED")"
printf '%s\n' "$SIGNER_OUTPUT"
if printf '%s' "$SIGNER_OUTPUT" | grep -qi 'Android Debug'; then
  echo "Refusing debug-signed APK for release download" >&2
  exit 1
fi
SIGNER_SHA256="$(printf '%s\n' "$SIGNER_OUTPUT" | sed -nE 's/^Signer #1 certificate SHA-256 digest: ([0-9a-fA-F]+).*/\1/p' | head -1 | tr 'A-F' 'a-f')"
if [ "$SIGNER_SHA256" != "$BASELINE_CERT_SHA256" ]; then
  echo "Refusing APK: signer certificate does not match the approved pin in $BASELINE_FILE" >&2
  exit 1
fi

BADGING="$("$ANDROID_HOME/build-tools/36.0.0/aapt" dump badging "$APK_STAGED" | head -1)"
printf '%s\n' "$BADGING"
STAGED_APP_ID="$(printf '%s' "$BADGING" | sed -nE "s/^package: name='([^']+)'.*/\1/p")"
STAGED_VERSION_CODE="$(printf '%s' "$BADGING" | sed -nE "s/.*versionCode='([0-9]+)'.*/\1/p")"
STAGED_VERSION_NAME="$(printf '%s' "$BADGING" | sed -nE "s/.*versionName='([^']+)'.*/\1/p")"
if [ "$STAGED_APP_ID" != "$BASELINE_APP_ID" ]; then
  echo "Refusing APK: package $STAGED_APP_ID is not $BASELINE_APP_ID" >&2
  exit 1
fi
if [ -z "$STAGED_VERSION_CODE" ] || [ "$STAGED_VERSION_CODE" -le "$BASELINE_VERSION_CODE" ]; then
  echo "Refusing APK: versionCode $STAGED_VERSION_CODE is not greater than published $BASELINE_VERSION_CODE" >&2
  exit 1
fi
if [ "$STAGED_VERSION_CODE" != "$GRADLE_VERSION_CODE" ] || [ "$STAGED_VERSION_NAME" != "$GRADLE_VERSION_NAME" ]; then
  echo "Refusing APK: badging $STAGED_VERSION_NAME ($STAGED_VERSION_CODE) does not match Gradle $GRADLE_VERSION_NAME ($GRADLE_VERSION_CODE)" >&2
  exit 1
fi
if [ -n "$APK_BACKUP" ] && [ -f "$APK_BACKUP" ]; then
  PREVIOUS_VERSION_CODE="$("$ANDROID_HOME/build-tools/36.0.0/aapt" dump badging "$APK_BACKUP" | head -1 | sed -nE "s/.*versionCode='([0-9]+)'.*/\1/p")"
  if [ -z "$PREVIOUS_VERSION_CODE" ] || [ "$STAGED_VERSION_CODE" -le "$PREVIOUS_VERSION_CODE" ]; then
    echo "Refusing APK: versionCode $STAGED_VERSION_CODE does not increase over the APK it would replace ($PREVIOUS_VERSION_CODE)" >&2
    exit 1
  fi
fi

# All checks passed: install atomically (temp file in the target
# directory, then rename) so readers never see a half-copied APK.
mkdir -p public/download docs/download
APK_INSTALL_TMP="$(mktemp public/download/.captain-ingobia.XXXXXX.apk)"
cp "$APK_STAGED" "$APK_INSTALL_TMP"
chmod 644 "$APK_INSTALL_TMP"
mv "$APK_INSTALL_TMP" "$APK_PUBLIC"
APK_INSTALL_TMP="$(mktemp docs/download/.captain-ingobia.XXXXXX.apk)"
cp "$APK_STAGED" "$APK_INSTALL_TMP"
chmod 644 "$APK_INSTALL_TMP"
mv "$APK_INSTALL_TMP" docs/download/captain-ingobia.apk
APK_INSTALL_TMP=""
APK_SHA256="$(sha256sum "$APK_STAGED" | cut -d' ' -f1)"
printf '%s  %s\n' "$APK_SHA256" "$APK_PUBLIC" | tee public/download/captain-ingobia.apk.sha256

# Record the new published identity so the next build must increase again.
node -e "
const fs = require('fs');
const file = 'android/release-baseline.json';
const baseline = JSON.parse(fs.readFileSync(file, 'utf8'));
baseline.publishedVersionCode = Number(process.argv[1]);
baseline.publishedVersionName = process.argv[2];
baseline.publishedSizeBytes = fs.statSync('public/download/captain-ingobia.apk').size;
baseline.publishedDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());
baseline.publishedSha256 = process.argv[3];
fs.writeFileSync(file, JSON.stringify(baseline, null, 2) + '\n');
" "$STAGED_VERSION_CODE" "$STAGED_VERSION_NAME" "$APK_SHA256"

rm -f "$APK_STAGED"
APK_STAGED=""
if [ -n "$APK_BACKUP" ]; then rm -f "$APK_BACKUP"; fi
APK_PUBLISHED=1
trap - EXIT INT TERM
ls -lh "$APK_PUBLIC"
