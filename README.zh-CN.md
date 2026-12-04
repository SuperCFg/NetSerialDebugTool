# SerialKit 串口与网络调试助手

[English](README.md) | [简体中文](README.zh-CN.md)

使用 **Go + Wails 3** 开发的串口与网络调试工具，支持串口以及 TCP、UDP、WebSocket 端点。界面运行在原生窗口中，Windows 使用 WebView2（Linux/macOS 使用 WebKit），前端资源已嵌入程序；Windows 版本编译后为单个便携 `.exe`。

![中文界面（已连接）](docs/screenshots/serialkit-zh-connected.png)

## 功能

- 自动枚举串口，显示设备描述、VID/PID、序列号；支持手动输入端口名
- 波特率、数据位、校验位、停止位可配置
- **网络调试**：TCP 客户端/服务端、UDP、WebSocket 客户端/服务端；TCP 服务端会向所有已连接客户端广播，UDP 可发送到固定目标或仅监听
- **统一收发**：时间戳、文本/HEX、暂停、自动滚动、循环发送和日志导出对串口与网络会话通用
- 文本 / HEX 两种接收显示，支持时间戳、自动滚动、暂停、清空
- 文本 / HEX 发送，支持无 / CR / LF / CRLF 行尾
- 循环发送、DTR/RTS 控制、CTS/DSR/DCD/RI 状态显示
- RX/TX 字节数、接收速率、会话时间统计
- 接收日志导出为 `.txt` / `.log`（UTF-8）
- 标题栏提供中英文切换，选择会被记住，原生窗口标题同步切换；首次启动跟随系统语言（`zh-*` 为中文，其他为英文）
- 记住上次使用的协议、串口或网络地址、串口参数、接收视图、发送模式、行尾和显示开关
- 可选异常断开自动重连：最多重试 8 次，间隔按 `1 秒 → 2 秒 → 4 秒 → 8 秒 → 10 秒` 递增，显示重试倒计时，可随时取消；手动断开不会触发重连
- 保存最近 30 条成功发送的内容；在发送框按 `Ctrl+↑` / `Ctrl+↓` 调出历史记录
- 所有串口数据在本机处理，不上传网络

## 界面截图

### 简体中文

![中文界面（已连接）](docs/screenshots/serialkit-zh-connected.png)

![中文界面（空闲）](docs/screenshots/serialkit-zh-idle.png)

### 网络调试

![中文 TCP 会话](docs/screenshots/serialkit-network-zh.png)

### 自动重连

![中文自动重连](docs/screenshots/serialkit-auto-reconnect-zh.png)

异常断开后会自动重试，并显示当前次数和下次重试倒计时。点击 **取消重连** 可随时停止；手动断开不会触发重试。

### English

![English connected](docs/screenshots/serialkit-en-connected.png)

![English idle](docs/screenshots/serialkit-en-idle.png)

## 直接运行

双击 `release/SerialKit-<版本>-win64/SerialKit.exe`。

运行环境：Windows 10/11 64 位，以及 Microsoft Edge WebView2 Runtime（Win10/11 通常自带）。

## 开发

```bash
# 安装前端依赖
cd frontend
npm install

# 开发模式（热重载）
cd ..
wails3 dev
```

## 构建与打包

```bash
# 构建 exe，并生成 release/ 下的便携目录、zip 和 sha256
./build.sh

# 复用已有 bin/serialkit.exe，只重新打包
./build.sh --skip-build

# 只生成便携目录，不压缩
./build.sh --no-zip
```

构建产物：

- `release/SerialKit-<版本>-win64/SerialKit.exe`
- `release/SerialKit-<版本>-win64.zip`
- `release/SerialKit-<版本>-win64.zip.sha256`

环境要求：Go 1.26+、Node.js 20+、Wails 3 CLI。版本号从 `build/config.yml` 的 `info.version` 读取。

## 跨平台发布（GitHub Actions）

工作流 `.github/workflows/release.yml` 在推送 `v*` 标签时构建 Windows x64、Linux x64 和 macOS universal 版本，并创建 GitHub Release。

```bash
# 预览（不会创建/推送标签）
./publish.sh --dry-run

# 使用 build/config.yml 中的版本发布
./publish.sh

# 指定版本发布；构建时写入各平台版本信息
./publish.sh --version 1.0.1
```

`publish.sh` 会检查当前分支（默认 `main`）和工作区，然后创建并推送带注释的 `v<版本>` 标签。版本号必须是 `X.Y.Z`。

构建产物：

- `SerialKit-<版本>-windows-x64.zip`
- `SerialKit-<版本>-linux-x64.tar.gz`
- `SerialKit-<版本>-macos-universal.zip`
- 每个压缩包对应的 `.sha256`

平台说明：Linux 需要 GTK 4 + WebKitGTK 6.0；macOS 版本为 ad-hoc 签名、未公证，首次打开需右键选择“打开”。详细说明见压缩包内 `README.txt`。

## 目录结构

```text
├── main.go                  应用入口、窗口和服务注册
├── serialservice.go         串口枚举、打开/关闭、收发、日志导出
├── networkservice.go        TCP/UDP/WebSocket 传输与会话
├── serialports_windows.go   Windows 注册表串口发现
├── build.sh                 构建与便携包打包脚本
├── publish.sh               发布脚本（推送标签触发 GitHub Actions）
├── .github/workflows/       GitHub Actions 跨平台构建
├── scripts/set-version.mjs  构建时写入版本号
├── packaging/README*.txt    各平台压缩包内使用说明
├── docs/screenshots/        README 截图
├── build/                   图标和各平台构建配置
└── frontend/                TypeScript + Vite 界面
    ├── index.html
    └── src/                 main.ts、i18n.ts、style.css、tokens.css
```

## 说明

连接前请关闭其他占用同一串口的软件；部分开发板需要正确的 DTR/RTS 电平才能收到数据。接收数据需要外接设备或回环线，未接设备时监视器会保持等待状态。网络会话请确认目标端口可达且未被防火墙拦截；TCP/WebSocket 服务端监听填写的地址（需要局域网访问时填 `0.0.0.0`），WebSocket 服务端使用 URL 中的路径，例如 `/ws`。
