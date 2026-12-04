SerialKit 串口与网络调试助手 1.0.0
==============================

Windows 串口与网络调试工具，支持串口、TCP、UDP 和 WebSocket，使用 Go + Wails 3 构建。

运行要求
  - Windows 10 / 11（64 位）
  - Microsoft Edge WebView2 Runtime（Windows 10/11 通常已自带；如无法启动请安装）
  - 不需要安装 Go、Node.js 或其他运行库

快速开始
  1. 双击 SerialKit.exe
  2. 选择协议：串口、TCP、UDP 或 WebSocket。串口模式会优先选中 USB 串口（如 CH340 的 COM3）
  3. 串口模式按设备说明设置波特率（默认 9600）、数据位、校验位、停止位；网络模式选择客户端/服务端并填写地址和端口
  4. 点击“连接”，接收数据会实时显示在右侧监视器
  5. 在“发送”区输入文本或 HEX 数据，点击“发送”或按 Ctrl + Enter

功能
  - 自动枚举本机串口，显示设备描述、VID/PID、序列号
  - 网络调试：TCP 客户端/服务端、UDP、WebSocket 客户端/服务端；TCP 服务端向所有客户端广播
  - 文本 / HEX 两种接收显示，时间戳、自动滚动、暂停、清空
  - 文本 / HEX 发送，可选无 / CR / LF / CRLF 行尾
  - 按间隔循环发送，DTR / RTS 线路控制，CTS / DSR / DCD / RI 状态显示
  - 接收统计（RX/TX 字节数、速率、会话时间）
  - 导出接收日志为 .txt / .log（UTF-8）
  - 标题栏支持中文 / English 切换，首次启动跟随系统语言
  - 所有会话数据仅在本机处理

注意
  - 连接前请关闭其他占用同一串口的软件（如厂商串口助手、Arduino IDE 串口监视器）
  - 部分开发板需要 DTR/RTS 电平正确才能收到数据，可在“线路信号”中切换
  - USB 转串口设备请先安装对应驱动（CH340、CP210x、FTDI 等）
  - 网络会话请确认目标端口可达且未被防火墙拦截；TCP/WebSocket 服务端监听填写的地址（局域网访问填 0.0.0.0），WebSocket 路径例如 /ws
  - 日志导出使用系统“另存为”对话框，默认 UTF-8 带 BOM，便于 Excel/记事本打开

从源码构建
  环境：Go 1.26+、Node.js 20+、Wails 3 CLI
    ./build.sh
  产物：release/SerialKit-<版本>-win64.zip

版本
  1.0.0  © 2026 SerialKit