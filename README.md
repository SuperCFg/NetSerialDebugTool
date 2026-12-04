# SerialKit — Serial & Network Debugger

[English](README.md) | [简体中文](README.zh-CN.md)

SerialKit is a serial-port and network debugging tool built with **Go + Wails 3**. It supports serial ports plus TCP, UDP, and WebSocket endpoints in one native window; frontend assets are embedded in the binary. Windows builds are available as a single portable `.exe`, and tagged releases ship native installers for Windows, Linux, and macOS.

![SerialKit connected in English](docs/screenshots/serialkit-en-connected.png)

## Features

- Enumerates serial ports automatically with device description, VID/PID, and serial number; manual port entry is also supported.
- Configurable baud rate, data bits, parity, and stop bits.
- **Network debugging:** TCP client/server, UDP, and WebSocket client/server. TCP servers broadcast to every connected client; UDP can send to a fixed target or only listen.
- **Unified receive/send workflow:** timestamps, text/HEX views, pause, auto-scroll, repeat sending, and log export work the same way for serial and network sessions.
- Text and HEX receive views with timestamps, auto-scroll, pause, and clear.
- Text and HEX send modes with no / CR / LF / CRLF line endings.
- Repeat sending, DTR/RTS line control, and CTS/DSR/DCD/RI status.
- RX/TX byte counters, receive rate, and session time.
- Export received logs as `.txt` / `.log` (UTF-8).
- Chinese/English UI switch in the header; the choice is remembered and the native window title follows it. On first launch the UI follows the system language (`zh-*` → Chinese, otherwise English).
- Remembers the last protocol, port or network target, serial parameters, receive view, send mode, line ending, and display toggles across launches.
- Optional auto-reconnect after an unexpected disconnect: up to 8 attempts with capped exponential backoff (`1s → 2s → 4s → 8s → 10s`), a visible retry countdown, and a cancel action. Manual disconnects never retry.
- Send history keeps the last 30 successful messages locally; press `Ctrl+↑` / `Ctrl+↓` in the send box to recall them.
- All serial data stays on the local machine.

## Screenshots

### English

![English connected](docs/screenshots/serialkit-en-connected.png)

![English idle](docs/screenshots/serialkit-en-idle.png)

### Network debugging

![English TCP session](docs/screenshots/serialkit-network-en.png)

### Auto-reconnect

![English auto-reconnect](docs/screenshots/serialkit-auto-reconnect-en.png)

When an unexpected disconnect happens, SerialKit retries automatically and shows the attempt count and next retry delay. Press **Cancel reconnect** at any time to stop; a manual disconnect never triggers a retry.

### 简体中文

![中文界面（已连接）](docs/screenshots/serialkit-zh-connected.png)

![中文界面（空闲）](docs/screenshots/serialkit-zh-idle.png)

## Install

Download the installer for your platform from the [latest release](https://github.com/SuperCFg/NetSerialDebugTool/releases/latest).

### Windows

Run `SerialKit-<version>-windows-x64-setup.exe` and follow the installer. It creates Start menu and desktop shortcuts and can be removed from **Apps & features**.

Requirements: Windows 10/11 64-bit and the Microsoft Edge WebView2 Runtime (normally included with Windows 10/11). The installer is not code-signed, so SmartScreen may show a warning.

### Linux

- Debian / Ubuntu: `sudo apt install ./SerialKit-<version>-linux-x64.deb`
- Fedora / RHEL: `sudo dnf install ./SerialKit-<version>-linux-x64.rpm`

The packages install the `serialkit` command, desktop entry, and icon. Requirements: GTK 4 and WebKitGTK 6.0 (the package declares the runtime dependencies). For serial ports, add your user to the `dialout` group and sign in again.

### macOS

Open `SerialKit-<version>-macos-universal.dmg`, then drag **SerialKit.app** to **Applications**. The app is universal (Apple Silicon + Intel) and requires macOS 12 or newer.

The build is ad-hoc signed but not notarized. On first launch, right-click the app and choose **Open**. If needed, remove the quarantine attribute:

```bash
xattr -dr com.apple.quarantine /Applications/SerialKit.app
```

The local Windows portable layout is still available after `./build.sh`: `release/SerialKit-<version>-win64/SerialKit.exe`.

## Development

```bash
# install frontend dependencies
cd frontend
npm install

# run in development mode with hot reload
cd ..
wails3 dev
```

## Build and package

```bash
# build the exe and create the portable folder, zip, and sha256
./build.sh

# reuse an existing bin/serialkit.exe
./build.sh --skip-build

# create the portable folder only, without the zip
./build.sh --no-zip
```

Outputs:

- `release/SerialKit-<version>-win64/SerialKit.exe`
- `release/SerialKit-<version>-win64.zip`
- `release/SerialKit-<version>-win64.zip.sha256`

Requirements: Go 1.26+, Node.js 20+, and the Wails 3 CLI. The version comes from `build/config.yml` (`info.version`).

## Cross-platform release (GitHub Actions)

The workflow at `.github/workflows/release.yml` builds Windows x64, Linux x64, and macOS universal packages when a `v*` tag is pushed, then creates a GitHub Release.

```bash
# preview the next patch version (v1.0.1 -> v1.0.2)
./publish.sh --dry-run

# publish: automatically bumps the patch number
./publish.sh

# or pin a specific version
./publish.sh --version 2.0.0
```

`publish.sh` checks the current branch (default `main`) and worktree. By default it takes the highest existing `vX.Y.Z` tag (or a higher `build/config.yml` version), adds one to the patch number, and creates and pushes an annotated tag. Use `--version` to override. The workflow writes the tag version into each platform's metadata.

Release assets are native installers, not source archives:

- `SerialKit-<version>-windows-x64-setup.exe` (NSIS installer)
- `SerialKit-<version>-linux-x64.deb` (Debian / Ubuntu)
- `SerialKit-<version>-linux-x64.rpm` (Fedora / RHEL)
- `SerialKit-<version>-macos-universal.dmg` (drag-to-Applications disk image)
- A matching `.sha256` for each installer

Platform notes: Linux requires GTK 4 + WebKitGTK 6.0. The macOS build is ad-hoc signed and not notarized; on first launch, right-click the app and choose **Open**. GitHub also displays automatically generated source archives for the tag; those are not needed to install or run SerialKit.

## Project layout

```text
├── main.go                  application entry, window and service registration
├── serialservice.go         serial enumeration, open/close, I/O, log export
├── networkservice.go        TCP/UDP/WebSocket transports and sessions
├── serialports_windows.go   Windows registry port discovery
├── build.sh                 build and portable package script
├── publish.sh               tag-based release script
├── .github/workflows/       cross-platform GitHub Actions
├── scripts/set-version.mjs  writes the version into platform metadata
├── packaging/README*.txt    per-platform notes used by the installers
├── docs/screenshots/        README screenshots
├── build/                   icons and platform build configuration
└── frontend/                TypeScript + Vite UI
    ├── index.html
    └── src/                 main.ts, i18n.ts, style.css, tokens.css
```

## Notes

Close other programs that use the same serial port before connecting. Some development boards require the correct DTR/RTS levels before they send data. Receiving data requires an attached device or a loopback adapter; without one, the monitor stays in its waiting state. For network sessions, make sure the target port is reachable and allowed by the firewall. TCP and WebSocket servers listen on the address you enter (use `0.0.0.0` to accept LAN clients); WebSocket servers use the path from the URL, for example `/ws`.
