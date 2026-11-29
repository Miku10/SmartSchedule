#!/usr/bin/env bash
# Builds a signed Android APK using only the Android SDK command line tools
# (aapt2 + javac + d8 + zipalign + apksigner). No Gradle, no network at build
# time beyond the already-installed SDK.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
SDK="${ANDROID_HOME:-$HOME/android-sdk}"
BT="$SDK/build-tools/34.0.0"
PLATFORM="$SDK/platforms/android-34/android.jar"
OUT="$ROOT/build"
KEYSTORE="$ROOT/keystore/smart-schedule.jks"
KS_PASS="${KS_PASS:-smart-schedule}"
KS_ALIAS="${KS_ALIAS:-smart-schedule}"

# d8 8.2.2 cannot parse class files produced by JDK 21 (NPE on nested classes),
# so the app is compiled with a real JDK 8 when one is installed.
JAVA8_BIN="${JAVA8_HOME:-/usr/lib/jvm/java-8-openjdk-amd64}/bin"
if [ -x "$JAVA8_BIN/javac" ]; then
  JAVAC="$JAVA8_BIN/javac"
  KEYTOOL="${KEYTOOL:-$JAVA8_BIN/keytool}"
else
  JAVAC="javac"
  KEYTOOL="${KEYTOOL:-keytool}"
fi

APP_ID="com.smartschedule.assistant"
VERSION_NAME="1.0.0"
VERSION_CODE="1"
MIN_SDK="24"
TARGET_SDK="34"

for f in "$BT/aapt2" "$BT/d8" "$BT/zipalign" "$BT/apksigner" "$PLATFORM"; do
  [ -e "$f" ] || { echo "missing build tool: $f" >&2; exit 1; }
done

rm -rf "$OUT"
mkdir -p "$OUT/compiled" "$OUT/gen" "$OUT/classes" "$OUT/dex" "$OUT/apk"

echo "==> 1/6 compile resources (aapt2)"
"$BT/aapt2" compile --dir "$ROOT/app/src/main/res" -o "$OUT/compiled/res.zip"

echo "==> 2/6 link resources + generate R.java"
"$BT/aapt2" link \
  -o "$OUT/apk/base.apk" \
  -I "$PLATFORM" \
  --manifest "$ROOT/app/src/main/AndroidManifest.xml" \
  --java "$OUT/gen" \
  --min-sdk-version "$MIN_SDK" \
  --target-sdk-version "$TARGET_SDK" \
  --version-code "$VERSION_CODE" \
  --version-name "$VERSION_NAME" \
  --auto-add-overlay \
  "$OUT/compiled/res.zip"

echo "==> 3/6 compile java ($($JAVAC -version 2>&1))"
find "$ROOT/app/src/main/java" "$OUT/gen" -name '*.java' > "$OUT/sources.txt"
"$JAVAC" -encoding UTF-8 -Xlint:-options \
  -classpath "$PLATFORM" \
  -d "$OUT/classes" \
  @"$OUT/sources.txt"

echo "==> 4/6 dex (d8)"
find "$OUT/classes" -name '*.class' > "$OUT/classes.txt"
"$BT/d8" --min-api "$MIN_SDK" --lib "$PLATFORM" --output "$OUT/dex" @"$OUT/classes.txt"

echo "==> 5/6 package"
cp "$OUT/apk/base.apk" "$OUT/apk/unsigned.apk"
(cd "$OUT/dex" && zip -q "$OUT/apk/unsigned.apk" classes.dex)
"$BT/zipalign" -f -p 4 "$OUT/apk/unsigned.apk" "$OUT/apk/aligned.apk"

echo "==> 6/6 sign"
mkdir -p "$ROOT/keystore"
if [ ! -f "$KEYSTORE" ]; then
  "$KEYTOOL" -genkeypair -v \
    -keystore "$KEYSTORE" \
    -alias "$KS_ALIAS" \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass "$KS_PASS" -keypass "$KS_PASS" \
    -dname "CN=Smart Schedule, OU=Mobile, O=Smart Schedule, L=Hangzhou, S=Zhejiang, C=CN" >/dev/null 2>&1
  echo "    created keystore $KEYSTORE"
fi
"$BT/apksigner" sign \
  --ks "$KEYSTORE" --ks-key-alias "$KS_ALIAS" \
  --ks-pass "pass:$KS_PASS" --key-pass "pass:$KS_PASS" \
  --out "$ROOT/SmartSchedule-$VERSION_NAME.apk" \
  "$OUT/apk/aligned.apk"

"$BT/apksigner" verify --print-certs "$ROOT/SmartSchedule-$VERSION_NAME.apk" | head -5
ls -lh "$ROOT/SmartSchedule-$VERSION_NAME.apk"
echo "==> done: $ROOT/SmartSchedule-$VERSION_NAME.apk"
