# SerialKit 串口调试助手

使用 **Go + Wails 3** 开发的 Windows 串口调试与数据监视工具。界面为原生窗口 + WebView2，程序编译后为单个 `.exe`，前端资源已嵌入。

## 功能

- 自动枚举串口，显示设备描述、VID/PID、序列号；支持手动输入端口名
- 波特率、数据位、校验位、停止位可配置
- 文本 / HEX 两种接收显示，支持时间戳、自动滚动、暂停、清空
- 文本 / HEX 发送，支持无 / CR / LF / CRLF 行尾
- 循环发送、DTR/RTS 控制、CTS/DSR/DCD/RI 状态显示
- RX/TX 字节数、接收速率、会话时间统计
- 接收日志导出为 `.txt` / `.log`（UTF-8）
- 所有数据在本机处理，不上传网络

## 直接运行

双击 `release/SerialKit-<版本>-win64/SerialKit.exe`。

运行环境：Windows 10/11 64 位，以及 WebView2 Runtime（Win10/11 通常自带）。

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

## 目录结构

```text
├── main.go                 应用入口、窗口和服务注册
├── serialservice.go        串口枚举、打开/关闭、收发、日志导出
├── build.sh                构建与便携包打包脚本
├── packaging/README.txt    便携包内使用说明
├── build/                  图标、Windows 构建配置和资源
└── frontend/               TypeScript + Vite 界面
    ├── index.html
    └── src/                main.ts、style.css、tokens.css
```

## 说明

连接前请关闭其他占用同一串口的软件；部分开发板需要正确的 DTR/RTS 电平才能收到数据。接收数据需要外接设备或回环线，未接设备时监视器会保持等待状态。