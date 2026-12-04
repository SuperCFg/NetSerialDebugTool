#!/usr/bin/env bash
# SerialKit 开发运行脚本。
# 用法: ./run.sh
# 运行中按 r / R 重新编译并重启，按 q / Q 退出。

set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

APP_NAME="serialkit"
APP_EXE="bin/${APP_NAME}.exe"

# 当前实例的 Windows 进程 ID（不是 Git Bash 的 $!，两者并不相同）
win_pid=""

info()  { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn()  { printf '\033[1;33m警告:\033[0m %s\n' "$*"; }
error() { printf '\033[1;31m错误:\033[0m %s\n' "$*" >&2; }

need() {
  command -v "$1" >/dev/null 2>&1 || {
    error "未找到 $1，请先安装并加入 PATH"
    exit 1
  }
}

is_pid_running() {
  local pid="$1"
  tasklist //FI "PID eq ${pid}" //NH 2>/dev/null \
    | tr -d '\r' \
    | grep -qE "(^|[[:space:]])${pid}([[:space:]]|$)"
}

# 列出使用本目录 bin/serialkit.exe 的进程。
# 不能只按镜像名 serialkit.exe 查，否则会误伤 release 目录下的 SerialKit.exe。
find_app_pids() {
  local win_exe
  win_exe="$(cygpath -w "$ROOT_DIR/$APP_EXE")"
  powershell.exe -NoProfile -NonInteractive -Command \
    "Get-CimInstance Win32_Process -Filter \"Name='${APP_NAME}.exe'\" | Where-Object { \$_.ExecutablePath -eq '${win_exe}' } | ForEach-Object { \$_.ProcessId }" \
    2>/dev/null | tr -d '\r' | grep -E '^[0-9]+$' || true
}

stop_pid() {
  local pid="$1" i
  taskkill //PID "$pid" >/dev/null 2>&1 || true
  for i in {1..30}; do
    is_pid_running "$pid" || return 0
    sleep 0.1
  done

  warn "正常关闭超时，强制结束 PID ${pid}"
  taskkill //F //PID "$pid" >/dev/null 2>&1 || true
  for i in {1..30}; do
    is_pid_running "$pid" || return 0
    sleep 0.1
  done
  return 1
}

stop_app() {
  if [[ -z "${win_pid:-}" ]]; then
    return 0
  fi

  local pid="$win_pid"
  win_pid=""
  if is_pid_running "$pid"; then
    info "停止当前实例 (PID ${pid}) ..."
    if ! stop_pid "$pid"; then
      error "无法结束进程 PID ${pid}"
      return 1
    fi
  fi
  return 0
}

stop_stale_instances() {
  local pids pid
  pids="$(find_app_pids)"
  [[ -n "$pids" ]] || return 0

  warn "检测到未关闭的开发实例，先停止：$(printf '%s' "$pids" | tr '\n' ' ')"
  while IFS= read -r pid; do
    [[ -n "$pid" ]] || continue
    if ! stop_pid "$pid"; then
      error "无法结束残留进程 PID ${pid}"
      return 1
    fi
  done <<< "$pids"
  return 0
}

build_app() {
  info "编译 SerialKit ..."
  if wails3 build; then
    info "编译完成"
    return 0
  fi
  error "编译失败"
  return 1
}

start_app() {
  local win_exe win_root out
  win_exe="$(cygpath -w "$ROOT_DIR/$APP_EXE")"
  win_root="$(cygpath -w "$ROOT_DIR")"

  info "启动 SerialKit ..."
  if ! out="$(powershell.exe -NoProfile -NonInteractive -Command \
      "(Start-Process -FilePath '${win_exe}' -WorkingDirectory '${win_root}' -PassThru).Id" 2>&1)"; then
    error "无法启动程序"
    printf '%s\n' "$out" >&2
    return 1
  fi

  win_pid="$(printf '%s\n' "$out" | tr -d '\r' | grep -E '^[0-9]+$' | tail -n 1)"
  if [[ -z "$win_pid" ]]; then
    error "无法获取程序进程 ID：${out}"
    return 1
  fi

  sleep 0.6
  if ! is_pid_running "$win_pid"; then
    error "程序启动后立即退出（PID ${win_pid}）"
    win_pid=""
    return 1
  fi
  info "已启动 (PID ${win_pid})"
}

show_controls() {
  printf '\n\033[1;36m控制:\033[0m 在本终端按 \033[1mr\033[0m 重新编译并重启，按 \033[1mq\033[0m 退出\n\n'
}

# 返回值: 0=重新编译, 1=退出, 2=程序自己退出了
wait_for_action() {
  local key rc
  while is_pid_running "$win_pid"; do
    if IFS= read -r -n 1 -s -t 1 key; then
      case "$key" in
        r|R) return 0 ;;
        q|Q) return 1 ;;
      esac
    else
      rc=$?
      # read 超时返回 142；小于等于 128 通常表示 stdin 已关闭
      if (( rc <= 128 )); then
        while is_pid_running "$win_pid"; do
          sleep 0.5
        done
        return 2
      fi
    fi
  done
  return 2
}

prompt_retry() {
  local key
  printf '按 r 重试编译，按 q 退出: '
  while :; do
    if IFS= read -r -n 1 -s key; then
      case "$key" in
        r|R) printf '\n'; return 0 ;;
        q|Q) printf '\n'; return 1 ;;
      esac
    else
      printf '\n'
      return 1
    fi
  done
}

cleanup() {
  trap - INT TERM EXIT
  stop_app >/dev/null 2>&1 || true
}
trap 'cleanup; exit 130' INT TERM
trap cleanup EXIT

need go
need node
need npm
need wails3
need cygpath
need powershell.exe
need tasklist
need taskkill

stop_stale_instances || exit 1

while :; do
  if ! build_app; then
    if prompt_retry; then
      continue
    fi
    exit 1
  fi

  if ! start_app; then
    stop_app || true
    if prompt_retry; then
      continue
    fi
    exit 1
  fi

  show_controls
  action=0
  wait_for_action || action=$?

  if (( action == 2 )); then
    win_pid=""
    info "程序已退出"
    exit 0
  fi

  stop_app || { error "无法停止当前实例，已中止"; exit 1; }

  if (( action == 1 )); then
    info "已退出"
    exit 0
  fi

  info "重新编译并重启 ..."
done
