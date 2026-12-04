#!/usr/bin/env bash
set -euo pipefail

# SerialKit Windows build and packaging script.
# Usage: ./build.sh [--skip-build] [--no-zip]

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

APP_NAME="serialkit"
APP_EXE="bin/${APP_NAME}.exe"
PRODUCT="SerialKit"

VERSION="$(awk -F'"' '/^[[:space:]]+version:[[:space:]]*"/ { print $2; exit }' build/config.yml)"
VERSION="${VERSION:-1.0.0}"

SKIP_BUILD=0
MAKE_ZIP=1

log()  { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m错误:\033[0m %s\n' "$*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "未找到 $1，请先安装并加入 PATH"; }

usage() {
  cat <<'EOF'
SerialKit 构建打包脚本

用法:
  ./build.sh                构建并生成便携包（exe + README + zip）
  ./build.sh --skip-build   复用 bin/serialkit.exe，只重新打包
  ./build.sh --no-zip       只生成 release/ 下的便携目录
  ./build.sh -h, --help     显示帮助

产物:
  release/SerialKit-<版本>-win64/SerialKit.exe
  release/SerialKit-<版本>-win64.zip
  release/SerialKit-<版本>-win64.zip.sha256
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-build) SKIP_BUILD=1 ;;
    --no-zip)     MAKE_ZIP=0 ;;
    -h|--help)    usage; exit 0 ;;
    *)            echo "未知参数：$1" >&2; usage; exit 2 ;;
  esac
  shift
done

need go
need node
need npm
need wails3

[[ -f packaging/README.txt ]] || die "缺少 packaging/README.txt"

if [[ "$SKIP_BUILD" -eq 0 ]]; then
  log "构建 ${PRODUCT} ${VERSION} ..."
  wails3 build
fi

[[ -f "$APP_EXE" ]] || die "构建产物不存在：$APP_EXE（可去掉 --skip-build 重试）"

STAGE_NAME="${PRODUCT}-${VERSION}-win64"
STAGE_DIR="release/${STAGE_NAME}"
ZIP_PATH="release/${STAGE_NAME}.zip"

log "整理便携目录 release/${STAGE_NAME}"
rm -rf "$STAGE_DIR"
mkdir -p "$STAGE_DIR"
cp -f "$APP_EXE" "$STAGE_DIR/SerialKit.exe"
cp -f packaging/README.txt "$STAGE_DIR/README.txt"

hash_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{ print $1 }'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{ print $1 }'
  else
    local ps
    if command -v powershell.exe >/dev/null 2>&1; then ps="powershell.exe"; else ps="powershell"; fi
    "$ps" -NoProfile -Command "(Get-FileHash -LiteralPath '$1' -Algorithm SHA256).Hash.ToLower()" | tr -d '\r'
  fi
}

if [[ "$MAKE_ZIP" -eq 1 ]]; then
  log "生成压缩包 release/${STAGE_NAME}.zip"
  rm -f "$ZIP_PATH" "${ZIP_PATH}.sha256"
  if command -v zip >/dev/null 2>&1; then
    ( cd release && zip -qr "${STAGE_NAME}.zip" "${STAGE_NAME}" )
  else
    if command -v powershell.exe >/dev/null 2>&1; then ps="powershell.exe"; else ps="powershell"; fi
    "$ps" -NoProfile -Command "Compress-Archive -LiteralPath '${STAGE_DIR}' -DestinationPath '${ZIP_PATH}' -Force"
  fi
  [[ -f "$ZIP_PATH" ]] || die "压缩包生成失败：$ZIP_PATH"
  printf '%s  %s\n' "$(hash_file "$ZIP_PATH")" "${STAGE_NAME}.zip" > "${ZIP_PATH}.sha256"
fi

printf '\n构建完成\n'
printf '  版本  : %s\n' "$VERSION"
printf '  程序  : %s\n' "$STAGE_DIR/SerialKit.exe"
printf '  大小  : %s MB\n' "$(awk "BEGIN { printf \"%.2f\", $(stat -c%s "$STAGE_DIR/SerialKit.exe") / 1048576 }")"
printf '  SHA256: %s\n' "$(hash_file "$STAGE_DIR/SerialKit.exe")"
if [[ "$MAKE_ZIP" -eq 1 ]]; then
  printf '  压缩包: %s\n' "$ZIP_PATH"
fi