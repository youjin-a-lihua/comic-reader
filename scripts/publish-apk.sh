#!/usr/bin/env bash
# 一键将已编译的正式签名 APK 发布到服务端 DATA_DIR/apk/，供 Android 客户端在线检测与一键更新。
#
# 用法：
#   ./scripts/publish-apk.sh <DATA_DIR> <VERSION> <BUILD_NUMBER> [NOTES] [APK_DIR]
# 示例：
#   ./scripts/publish-apk.sh /vol2/@appdata/fn-comic-reader/data 1.7.3 19 "新增应用内一键更新"
set -euo pipefail

DATA_DIR="${1:?missing DATA_DIR}"
VERSION="${2:?missing VERSION (e.g. 1.7.3)}"
BUILD_NUMBER="${3:?missing BUILD_NUMBER (e.g. 19)}"
NOTES="${4:-优化体验并修复已知问题}"
SRC_DIR="${5:-client/build/app/outputs/flutter-apk}"

OUT_DIR="${DATA_DIR%/}/apk"
mkdir -p "$OUT_DIR"

ARM64_SRC="$SRC_DIR/app-arm64-v8a-release.apk"
if [ ! -f "$ARM64_SRC" ]; then
  echo "ERROR: $ARM64_SRC not found" >&2
  exit 1
fi

# 清理旧版本 APK，避免目录膨胀
rm -f "$OUT_DIR"/comic-reader-v*.apk

ARM64_NAME="comic-reader-v${VERSION}-arm64.apk"
cp -f "$ARM64_SRC" "$OUT_DIR/$ARM64_NAME"
chmod 644 "$OUT_DIR/$ARM64_NAME"

X86_NAME=""
if [ -f "$SRC_DIR/app-x86_64-release.apk" ]; then
  X86_NAME="comic-reader-v${VERSION}-x86_64.apk"
  cp -f "$SRC_DIR/app-x86_64-release.apk" "$OUT_DIR/$X86_NAME"
  chmod 644 "$OUT_DIR/$X86_NAME"
fi

V7_NAME=""
if [ -f "$SRC_DIR/app-armeabi-v7a-release.apk" ]; then
  V7_NAME="comic-reader-v${VERSION}-armv7.apk"
  cp -f "$SRC_DIR/app-armeabi-v7a-release.apk" "$OUT_DIR/$V7_NAME"
  chmod 644 "$OUT_DIR/$V7_NAME"
fi

python3 - "$OUT_DIR" "$VERSION" "$BUILD_NUMBER" "$NOTES" "$ARM64_NAME" "$X86_NAME" "$V7_NAME" <<'PY'
import hashlib, json, os, sys, datetime

out_dir, ver, build_no, notes, arm64, x86, v7 = sys.argv[1:8]

def info(fname):
    p = os.path.join(out_dir, fname)
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return {"file": fname, "size": os.path.getsize(p), "sha256": h.hexdigest()}

arm_info = info(arm64)
files = {"arm64-v8a": arm_info}
if x86:
    files["x86_64"] = info(x86)
if v7:
    files["armeabi-v7a"] = info(v7)

payload = {
    "version": ver,
    "buildNumber": int(build_no),
    "notes": notes,
    "file": arm_info["file"],
    "size": arm_info["size"],
    "sha256": arm_info["sha256"],
    "files": files,
    "publishedAt": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
}
tmp = os.path.join(out_dir, "latest.json.tmp")
dst = os.path.join(out_dir, "latest.json")
with open(tmp, "w", encoding="utf-8") as f:
    json.dump(payload, f, ensure_ascii=False, indent=2)
os.chmod(tmp, 0o644)
os.replace(tmp, dst)
print("Published:", dst)
print(json.dumps(payload, ensure_ascii=False, indent=2))
PY
chmod 755 "$OUT_DIR"
