#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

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
restore_previous() {
  if [ -n "$APK_BACKUP" ] && [ -f "$APK_BACKUP" ] && [ ! -f "$APK_PUBLIC" ]; then
    mkdir -p public/download
    mv "$APK_BACKUP" "$APK_PUBLIC"
  fi
}
trap restore_previous ERR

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
mkdir -p public/download docs/download
cp "$SOURCE_APK" "$APK_PUBLIC"
cp "$SOURCE_APK" docs/download/captain-ingobia.apk
if [ -n "$APK_BACKUP" ]; then rm -f "$APK_BACKUP"; fi
trap - ERR

sha256sum "$APK_PUBLIC" | tee public/download/captain-ingobia.apk.sha256
ls -lh "$APK_PUBLIC"
SIGNER_OUTPUT="$("$ANDROID_HOME/build-tools/36.0.0/apksigner" verify --verbose --print-certs "$APK_PUBLIC")"
printf '%s\n' "$SIGNER_OUTPUT"
if printf '%s' "$SIGNER_OUTPUT" | grep -qi 'Android Debug'; then
  echo "Refusing debug-signed APK for release download" >&2
  exit 1
fi
"$ANDROID_HOME/build-tools/36.0.0/aapt" dump badging "$APK_PUBLIC" | head -5
