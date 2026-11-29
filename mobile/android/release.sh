#!/usr/bin/env bash
# Builds a self-contained APK (web UI bundled inside) and publishes it to
# GitHub Releases, which is the app's only update channel.
#
# Usage:
#   GH_TOKEN=ghp_xxx ./release.sh              # build + create the GitHub release
#   GH_TOKEN=ghp_xxx VERSION_NAME=1.1.0 ./release.sh
#   PUBLISH=0 ./release.sh                     # build only
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
REPO_DIR="$(cd "$ROOT/../.." && pwd)"
SDK="${ANDROID_HOME:-$HOME/android-sdk}"
BT="$SDK/build-tools/34.0.0"
PLATFORM="$SDK/platforms/android-34/android.jar"
ASSETS="$ROOT/app/src/main/assets/www"
OUT="$ROOT/build"
KEYSTORE="$ROOT/keystore/smart-schedule.jks"
KS_PASS="${KS_PASS:-smart-schedule}"
KS_ALIAS="${KS_ALIAS:-smart-schedule}"
PUBLISH="${PUBLISH:-1}"
GH_REPO="${GH_REPO:-Miku10/SmartSchedule}"

# Version comes from git tag when available, otherwise explicit / bumped.
VERSION_NAME="${VERSION_NAME:-}"
VERSION_CODE="${VERSION_CODE:-}"

JAVA8_BIN="${JAVA8_HOME:-/usr/lib/jvm/java-8-openjdk-amd64}/bin"
if [ -x "$JAVA8_BIN/javac" ]; then
  JAVAC="$JAVA8_BIN/javac"
  KEYTOOL="${KEYTOOL:-$JAVA8_BIN/keytool}"
else
  JAVAC="javac"
  KEYTOOL="${KEYTOOL:-keytool}"
fi

for f in "$BT/aapt2" "$BT/d8" "$BT/zipalign" "$BT/apksigner" "$PLATFORM"; do
  [ -e "$f" ] || { echo "missing build tool: $f" >&2; exit 1; }
done

if [ -z "$VERSION_NAME" ]; then
  if [ -d "$REPO_DIR/.git" ]; then
    TAG=$(git -C "$REPO_DIR" describe --tags --abbrev=0 2>/dev/null || true)
    VERSION_NAME="${TAG#v}"
  fi
fi
[ -n "$VERSION_NAME" ] || VERSION_NAME="1.0.0"

if [ -z "$VERSION_CODE" ]; then
  MAJOR=$(echo "$VERSION_NAME" | cut -d. -f1)
  MINOR=$(echo "$VERSION_NAME" | cut -d. -f2)
  PATCH=$(echo "$VERSION_NAME" | cut -d. -f3)
  MINOR=${MINOR:-0}
  PATCH=${PATCH:-0}
  VERSION_CODE=$((MAJOR * 10000 + MINOR * 100 + PATCH))
fi

MIN_SDK="24"
TARGET_SDK="34"
APK_NAME="SmartSchedule-$VERSION_NAME.apk"

echo "==> 0/7 bundle web UI into assets"
if [ "${SKIP_WEB_BUILD:-0}" != "1" ]; then
  if [ -d "$REPO_DIR/web/dist" ] && [ -f "$REPO_DIR/web/dist/index.html" ]; then
    rm -rf "$ASSETS"
    mkdir -p "$ASSETS"
    cp -r "$REPO_DIR/web/dist/." "$ASSETS/"
  else
    echo "web/dist missing — run the Vite build first" >&2
    exit 1
  fi
fi
[ -f "$ASSETS/index.html" ] || { echo "assets/www/index.html missing" >&2; exit 1; }

rm -rf "$OUT"
mkdir -p "$OUT/compiled" "$OUT/gen" "$OUT/classes" "$OUT/dex" "$OUT/apk"

echo "==> 1/7 compile resources (aapt2)"
"$BT/aapt2" compile --dir "$ROOT/app/src/main/res" -o "$OUT/compiled/res.zip"

echo "==> 2/7 link resources + generate R.java"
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

echo "==> 3/7 compile java ($("$JAVAC" -version 2>&1))"
find "$ROOT/app/src/main/java" "$OUT/gen" -name '*.java' > "$OUT/sources.txt"
"$JAVAC" -encoding UTF-8 -Xlint:-options \
  -classpath "$PLATFORM" \
  -d "$OUT/classes" \
  @"$OUT/sources.txt"

echo "==> 4/7 dex (d8)"
find "$OUT/classes" -name '*.class' > "$OUT/classes.txt"
"$BT/d8" --min-api "$MIN_SDK" --lib "$PLATFORM" --output "$OUT/dex" @"$OUT/classes.txt"

echo "==> 5/7 package (with bundled assets)"
cp "$OUT/apk/base.apk" "$OUT/apk/unsigned.apk"
(cd "$OUT/dex" && zip -q "$OUT/apk/unsigned.apk" classes.dex)
(cd "$ROOT/app/src/main" && zip -q -r "$OUT/apk/unsigned.apk" assets)
"$BT/zipalign" -f -p 4 "$OUT/apk/unsigned.apk" "$OUT/apk/aligned.apk"

echo "==> 6/7 sign"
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
  --out "$ROOT/$APK_NAME" \
  "$OUT/apk/aligned.apk"
"$BT/apksigner" verify "$ROOT/$APK_NAME"
ls -lh "$ROOT/$APK_NAME"

echo "==> 7/7 publish to GitHub Releases"
if [ "$PUBLISH" != "1" ]; then
  echo "    skipped (PUBLISH=0)"
  echo "==> done: $ROOT/$APK_NAME"
  exit 0
fi

if [ -z "${GH_TOKEN:-}" ]; then
  echo "GH_TOKEN is required to publish. Set GH_TOKEN=ghp_... and re-run." >&2
  echo "Built APK kept at: $ROOT/$APK_NAME" >&2
  exit 2
fi

TAG="v$VERSION_NAME"
NOTES_FILE="$ROOT/../RELEASE_NOTES.md"
if [ ! -f "$NOTES_FILE" ]; then
  NOTES_FILE="$OUT/notes.md"
  cat > "$NOTES_FILE" <<MD
智能日程助手 $VERSION_NAME

- 内置界面，离线可用
- 手机系统日历读写
- 精确本地提醒
MD
fi

api() {
  local method="$1"; local url="$2"; shift 2
  curl -sS -X "$method" \
    -H "Authorization: Bearer $GH_TOKEN" \
    -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" \
    "$@" "$url"
}

echo "    checking for existing release $TAG"
EXISTING=$(api GET "https://api.github.com/repos/$GH_REPO/releases/tags/$TAG" -o /tmp/rel.json -w '%{http_code}')
if [ "$EXISTING" = "200" ]; then
  RELEASE_ID=$(grep -o '"id":[0-9]*' /tmp/rel.json | head -1 | cut -d: -f2)
  echo "    release exists (id=$RELEASE_ID), uploading asset"
else
  echo "    creating release $TAG"
  api POST "https://api.github.com/repos/$GH_REPO/releases" \
    -d "$(python3 - "$TAG" "$VERSION_NAME" "$NOTES_FILE" <<'PY'
import json, sys
tag, name, notes_path = sys.argv[1], sys.argv[2], sys.argv[3]
body = open(notes_path, encoding="utf-8").read()
print(json.dumps({"tag_name": tag, "name": f"智能日程助手 {name}", "body": body, "draft": False, "prerelease": False}))
PY
)" > /tmp/rel_new.json
  RELEASE_ID=$(grep -o '"id":[0-9]*' /tmp/rel_new.json | head -1 | cut -d: -f2)
  if [ -z "$RELEASE_ID" ]; then
    echo "    failed to create release:" >&2
    cat /tmp/rel_new.json >&2
    exit 1
  fi
fi

echo "    uploading $APK_NAME"
UPLOAD_URL="https://uploads.github.com/repos/$GH_REPO/releases/$RELEASE_ID/assets?name=$APK_NAME"
api POST "$UPLOAD_URL" \
  -H "Content-Type: application/vnd.android.package-archive" \
  --data-binary "@$ROOT/$APK_NAME" > /tmp/asset.json

BROWSER_URL=$(grep -o '"browser_download_url":"[^"]*"' /tmp/asset.json | head -1 | cut -d'"' -f4)
if [ -z "$BROWSER_URL" ]; then
  echo "    asset upload failed:" >&2
  cat /tmp/asset.json >&2
  exit 1
fi

echo "    published: $BROWSER_URL"
echo "    release page: https://github.com/$GH_REPO/releases/tag/$TAG"
echo "==> done: $ROOT/$APK_NAME"
