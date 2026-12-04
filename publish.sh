#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

REMOTE="origin"
BRANCH="main"
VERSION=""
DRY_RUN=0
ASSUME_YES=0
ALLOW_DIRTY=0
EXPLICIT_VERSION=0

log() { printf '==> %s\n' "$*"; }
die() { printf '错误: %s\n' "$*" >&2; exit 1; }

next_patch() {
  local major minor patch
  IFS=. read -r major minor patch <<< "$1"
  printf '%s.%s.%s\n' "$major" "$minor" "$((patch + 1))"
}

usage() {
  cat <<'EOF'
SerialKit 发布脚本

默认取当前最高版本标签（或更高的 build/config.yml 版本）的补丁号 +1
（例如 v1.0.1 -> 1.0.2），创建并推送 v<版本> 标签，触发 GitHub Actions
构建 Windows、Linux、macOS 安装包并创建 Release。
也可用 --version 指定具体版本。

用法:
  ./publish.sh [选项]

选项:
  --version X.Y.Z   指定发布版本；默认自动递增补丁号
  --branch NAME     要求当前分支（默认 main）
  --remote NAME     远端名（默认 origin）
  --allow-dirty     允许工作区有未提交的已跟踪改动（不会进入标签）
  --dry-run         只检查并打印命令，不创建/推送标签
  --yes, -y         跳过确认
  -h, --help        显示帮助

示例:
  ./publish.sh --dry-run
  ./publish.sh --yes
  ./publish.sh --version 2.0.0
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --version)
      [[ $# -ge 2 ]] || die "--version 需要参数"
      VERSION="$2"
      EXPLICIT_VERSION=1
      shift 2
      ;;
    --branch)
      [[ $# -ge 2 ]] || die "--branch 需要参数"
      BRANCH="$2"
      shift 2
      ;;
    --remote)
      [[ $# -ge 2 ]] || die "--remote 需要参数"
      REMOTE="$2"
      shift 2
      ;;
    --allow-dirty)
      ALLOW_DIRTY=1
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --yes|-y)
      ASSUME_YES=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die "未知参数: $1（使用 --help 查看帮助）"
      ;;
  esac
done

command -v git >/dev/null 2>&1 || die "未找到 git"
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || die "当前目录不是 git 仓库"

if [[ -z "$VERSION" ]]; then
  VERSION="$(awk -F'"' '/^[[:space:]]+version:[[:space:]]*"/ { print $2; exit }' build/config.yml || true)"
fi
VERSION="${VERSION#v}"
[[ -n "$VERSION" ]] || die "无法从 build/config.yml 读取版本，请使用 --version"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "版本号必须为 X.Y.Z: $VERSION"

CURRENT_BRANCH="$(git rev-parse --abbrev-ref HEAD)"

if [[ "$CURRENT_BRANCH" != "$BRANCH" ]]; then
  die "当前分支为 $CURRENT_BRANCH，发布需要 $BRANCH（或使用 --branch 指定）"
fi

git fetch "$REMOTE" --tags --force >/dev/null 2>&1 || die "无法从 $REMOTE 获取标签"

if [[ $EXPLICIT_VERSION -eq 0 ]]; then
  BASE_VERSION="$VERSION"
  LATEST_TAG="$(git tag -l 'v*' | sed 's/^v//' | grep -E '^[0-9]+\.[0-9]+\.[0-9]+$' | sort -t. -k1,1n -k2,2n -k3,3n | tail -n 1 || true)"
  if [[ -n "$LATEST_TAG" ]]; then
    BASE_VERSION="$(printf '%s\n%s\n' "$VERSION" "$LATEST_TAG" | sort -t. -k1,1n -k2,2n -k3,3n | tail -n 1)"
  fi
  VERSION="$(next_patch "$BASE_VERSION")"
  printf '自动版本: %s -> %s（补丁号 +1）\n' "$BASE_VERSION" "$VERSION"
fi

TAG="v$VERSION"

if [[ $ALLOW_DIRTY -eq 0 ]] && ! git diff-index --quiet HEAD --; then
  die "工作区有未提交的已跟踪改动，请先提交，或使用 --allow-dirty"
fi
if [[ $ALLOW_DIRTY -eq 1 ]] && ! git diff-index --quiet HEAD --; then
  printf '警告: 工作区有未提交改动，它们不会进入 %s 标签。\n' "$TAG" >&2
fi

if git rev-parse --verify -q "refs/remotes/$REMOTE/$BRANCH" >/dev/null; then
  LOCAL_HEAD="$(git rev-parse HEAD)"
  REMOTE_HEAD="$(git rev-parse "refs/remotes/$REMOTE/$BRANCH")"
  if [[ "$LOCAL_HEAD" != "$REMOTE_HEAD" ]]; then
    die "本地 $BRANCH 与 $REMOTE/$BRANCH 不一致，请先 pull 或 push"
  fi
fi

if git rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then
  die "本地已存在标签 $TAG"
fi

set +e
git ls-remote --exit-code --tags "$REMOTE" "refs/tags/$TAG" >/dev/null 2>&1
REMOTE_TAG_STATUS=$?
set -e
if [[ $REMOTE_TAG_STATUS -eq 0 ]]; then
  die "远端已存在标签 $TAG"
elif [[ $REMOTE_TAG_STATUS -ne 2 ]]; then
  die "无法查询远端标签（退出码 $REMOTE_TAG_STATUS）"
fi

REMOTE_URL="$(git remote get-url "$REMOTE")"
SLUG="${REMOTE_URL#git@github.com:}"
SLUG="${SLUG#ssh://git@github.com/}"
SLUG="${SLUG#https://github.com/}"
SLUG="${SLUG%.git}"
ACTIONS_URL="https://github.com/${SLUG}/actions/workflows/release.yml"
RELEASE_URL="https://github.com/${SLUG}/releases/tag/$TAG"

printf '\n发布信息\n'
printf '  版本: %s\n' "$VERSION"
printf '  标签: %s\n' "$TAG"
printf '  分支: %s\n' "$CURRENT_BRANCH"
printf '  远端: %s\n' "$REMOTE"
printf '  工作流: %s\n\n' "$ACTIONS_URL"

if [[ $DRY_RUN -eq 1 ]]; then
  log "dry-run: git tag -a \"$TAG\" -m \"SerialKit $VERSION\""
  log "dry-run: git push \"$REMOTE\" \"$TAG\""
  printf '\n发布页（构建完成后）: %s\n' "$RELEASE_URL"
  exit 0
fi

if [[ $ASSUME_YES -eq 0 ]]; then
  if [[ ! -t 0 ]]; then
    die "非交互环境请加 --yes"
  fi
  read -r -p "创建并推送标签 $TAG？[y/N] " ANSWER
  [[ "$ANSWER" =~ ^[Yy]$ ]] || { echo "已取消"; exit 0; }
fi

log "创建标签 $TAG"
git tag -a "$TAG" -m "SerialKit $VERSION"

log "推送标签到 $REMOTE"
git push "$REMOTE" "$TAG"

printf '\n已触发 GitHub Actions 构建各平台安装包。\n'
printf '  工作流: %s\n' "$ACTIONS_URL"
printf '  发布页: %s\n' "$RELEASE_URL"
printf '  发布页只包含安装包；GitHub 自动生成的源码压缩包可忽略。\n'
