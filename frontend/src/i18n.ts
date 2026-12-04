export type Language = "zh" | "en";

const STORAGE_KEY = "serialkit.language";

const en = {
  "app.title": "SerialKit · Serial Debugger",
  "brand.title": "SerialKit",
  "brand.sub": "Serial Debugger",
  "lang.aria": "Interface language",
  "aria.close": "Close",
  "aria.sendPanel": "Send data",
  "status.disconnected": "Disconnected",
  "status.metaIdle": "Select a port to start",
  "panel.connectionAria": "Serial connection settings",
  "panel.connectionTitle": "Connection",
  "panel.connectionSubtitle": "Port and line settings",
  "action.refreshPorts": "Refresh port list",
  "label.port": "Port",
  "action.manualInput": "Manual input",
  "action.manualList": "Choose from list",
  "aria.portSelect": "Serial port",
  "placeholder.manualPort": "COM3 or /dev/ttyUSB0",
  "aria.manualPort": "Manual serial port",
  "label.baudRate": "Baud rate",
  "label.dataBits": "Data bits",
  "label.parity": "Parity",
  "label.stopBits": "Stop bits",
  "parity.none": "None",
  "parity.odd": "Odd",
  "parity.even": "Even",
  "label.lineSignals": "Line signals",
  "hint.lineSignals": "Applied immediately after connecting",
  "aria.modemInputs": "Modem input signals",
  "action.connect": "Connect",
  "action.disconnect": "Disconnect",
  "action.connecting": "Connecting…",
  "hint.connect": "Close other serial tools before connecting",
  "aria.console": "Receive monitor",
  "console.title": "Receive monitor",
  "live.waiting": "Waiting",
  "live.live": "Receiving",
  "live.paused": "Paused",
  "aria.viewFormat": "Display format",
  "label.text": "Text",
  "label.hex": "HEX",
  "title.timestamps": "Show timestamps",
  "aria.timestamps": "Show timestamps",
  "title.showTimestamps": "Hide timestamps",
  "title.hideTimestamps": "Show timestamps",
  "title.autoscroll": "Auto-scroll",
  "aria.autoscroll": "Auto-scroll",
  "title.pause": "Pause receiving",
  "aria.pause": "Pause receiving",
  "action.pause": "Pause receiving",
  "action.resume": "Resume receiving",
  "title.clear": "Clear receive area",
  "aria.clear": "Clear receive area",
  "title.export": "Export log",
  "aria.export": "Export log",
  "aria.log": "Serial data",
  "empty.title": "Waiting for serial data",
  "empty.body": "Choose a port and connect; incoming data will appear here in real time",
  "empty.step1": "Choose port",
  "empty.step2": "Set parameters",
  "empty.step3": "Start receiving",
  "paused.prefix": "Receiving paused",
  "paused.suffix": "waiting",
  "stat.session": "Session",
  "line.count": "{count} lines",
  "line.countOne": "{count} line",
  "send.title": "Send",
  "aria.sendFormat": "Send format",
  "label.lineEnding": "Line ending",
  "aria.lineEnding": "Line ending",
  "lineEnding.none": "None",
  "title.repeat": "Send repeatedly at the set interval",
  "label.repeat": "Repeat",
  "aria.repeatInterval": "Repeat interval (ms)",
  "title.repeatInterval": "Repeat interval (ms)",
  "placeholder.sendText": "Type text to send; Unicode is supported",
  "placeholder.sendHex": "Enter hex, e.g. 01 03 00 00 00 0A",
  "send.bytes": "{count} bytes",
  "send.bytesOne": "{count} byte",
  "hint.ctrlEnter": "Ctrl + Enter to send",
  "hint.history": "Ctrl + ↑/↓ history",
  "action.send": "Send",
  "action.stop": "Stop",
  "send.sending": "Sending…",
  "footer.local": "Local serial · data stays on this device",
  "status.connecting": "Connecting",
  "status.opening": "Opening port…",
  "status.connected": "Connected {port}",
  "status.metaConnected": "Serial port connected",
  "hint.connected": "Data is processed locally; receiving stops after disconnect",
  "toast.portsFound": "Found {count} serial ports",
  "toast.noPorts": "No serial ports found",
  "error.refreshPorts": "Failed to refresh ports: {error}",
  "port.noDeviceOption": "No serial ports found",
  "port.manualTitle": "Manual port",
  "port.manualPlaceholder": "Enter a port name, e.g. COM3",
  "port.noPortsTitle": "No serial ports",
  "port.noSelectionTitle": "No port selected",
  "port.noPortsSubtitle": "Check the device connection or switch to manual input",
  "port.noSelectionSubtitle": "Select a port from the list",
  "port.deviceFallback": "Serial port",
  "port.usbFallback": "USB serial device",
  "error.selectPort": "Select a serial port",
  "error.enterPort": "Enter a serial port name",
  "error.baud": "Enter a valid baud rate (integer from 1 to 12000000)",
  "error.dataBits": "Select valid data bits (5–8)",
  "error.openFailed": "The port could not be opened. Check whether another program is using it.",
  "toast.connected": "Connected to {port}",
  "toast.disconnected": "Disconnected",
  "error.hexChars": "Contains non-hexadecimal characters",
  "error.hexEven": "Hexadecimal digits must come in pairs",
  "send.formatError": "Invalid format",
  "toast.connectFirst": "Connect a serial port first",
  "error.sendInvalid": "Invalid send data: {error}",
  "toast.sendInvalid": "Invalid send data",
  "toast.repeatEmpty": "Enter data to send repeatedly",
  "toast.repeatStopped": "Invalid send data; repeat stopped",
  "error.noBytes": "No data was written to the port",
  "error.sendFailed": "Send failed: {error}",
  "toast.sendFailed": "Send failed",
  "toast.cleared": "Receive buffer cleared",
  "toast.noExport": "No data to export",
  "toast.saved": "Log saved",
  "error.saveFailed": "Failed to save log: {error}",
  "toast.saveFailed": "Failed to save log",
  "log.title": "SerialKit · Session log",
  "log.exportedAt": "Exported: {date}",
  "log.port": "Port: {port}  {frame}",
  "log.received": "Received: {value}",
  "log.sent": "Sent: {value}",
  "log.format": "Display: {value}",
  "protocol.aria": "Debug protocol",
  "protocol.serial": "Serial",
  "protocol.tcp": "TCP",
  "protocol.udp": "UDP",
  "protocol.websocket": "WebSocket",
  "label.netMode": "Mode",
  "net.client": "Client",
  "net.server": "Server",
  "label.netAddress": "Address",
  "label.netTarget": "Target",
  "label.netListen": "Listen address",
  "aria.netAddress": "Network address",
  "hint.netAddress": "host:port",
  "hint.tcpAddress": "host:port",
  "hint.udpTarget": "host:port (optional)",
  "hint.wsAddress": "ws://host:port/path",
  "label.localPort": "Local port",
  "hint.localPort": "0 selects a free port",
  "placeholder.netClient": "127.0.0.1:9000",
  "placeholder.netServer": "0.0.0.0:9000",
  "placeholder.netUdp": "127.0.0.1:9000 (optional)",
  "placeholder.netWs": "ws://127.0.0.1:9000/ws",
  "net.noAddress": "No address set",
  "net.peers": "{count} peers",
  "net.peersOne": "{count} peer",
  "status.listening": "Listening on {addr}",
  "status.metaNetIdle": "Choose a protocol to start",
  "hint.connectNet": "Check the target address and port before connecting",
  "hint.connectedNet": "Network data is captured locally; receiving stops after disconnect",
  "empty.netTitle": "Waiting for network data",
  "empty.netBody": "Connect a TCP, UDP, or WebSocket endpoint; incoming data will appear here",
  "empty.netStep1": "Choose protocol",
  "empty.netStep2": "Set address",
  "empty.netStep3": "Start receiving",
  "footer.network": "Local network · data stays on this device",
  "error.netAddress": "Enter a network address",
  "error.localPort": "Enter a valid local port (0–65535)",
  "log.network": "Endpoint: {protocol} {role}  {local} → {remote}",
  "panel.netSubtitle": "Network and transport settings",
  "error.unknown": "Unknown error",
} as const;

type MessageKey = keyof typeof en;

const zh: Record<MessageKey, string> = {
  "app.title": "串口调试助手 · SerialKit",
  "brand.title": "串口调试助手",
  "brand.sub": "SerialKit",
  "lang.aria": "界面语言",
  "aria.close": "关闭提示",
  "aria.sendPanel": "数据发送",
  "status.disconnected": "未连接",
  "status.metaIdle": "选择串口开始调试",
  "panel.connectionAria": "串口连接设置",
  "panel.connectionTitle": "连接设置",
  "panel.connectionSubtitle": "串口与通信参数",
  "action.refreshPorts": "刷新串口列表",
  "label.port": "串口",
  "action.manualInput": "手动输入",
  "action.manualList": "从列表选择",
  "aria.portSelect": "串口",
  "placeholder.manualPort": "COM3 或 /dev/ttyUSB0",
  "aria.manualPort": "手动输入串口",
  "label.baudRate": "波特率",
  "label.dataBits": "数据位",
  "label.parity": "校验",
  "label.stopBits": "停止位",
  "parity.none": "无",
  "parity.odd": "奇校验",
  "parity.even": "偶校验",
  "label.lineSignals": "线路信号",
  "hint.lineSignals": "连接后即时生效",
  "aria.modemInputs": "调制解调器输入信号",
  "action.connect": "连接",
  "action.disconnect": "断开连接",
  "action.connecting": "连接中…",
  "hint.connect": "连接前请关闭其他串口工具",
  "aria.console": "接收监视器",
  "console.title": "接收监视器",
  "live.waiting": "待连接",
  "live.live": "实时接收",
  "live.paused": "已暂停",
  "aria.viewFormat": "显示格式",
  "label.text": "文本",
  "label.hex": "HEX",
  "title.timestamps": "显示时间戳",
  "aria.timestamps": "显示时间戳",
  "title.showTimestamps": "隐藏时间戳",
  "title.hideTimestamps": "显示时间戳",
  "title.autoscroll": "自动滚动",
  "aria.autoscroll": "自动滚动",
  "title.pause": "暂停接收",
  "aria.pause": "暂停接收",
  "action.pause": "暂停接收",
  "action.resume": "继续接收",
  "title.clear": "清空接收区",
  "aria.clear": "清空接收区",
  "title.export": "导出日志",
  "aria.export": "导出日志",
  "aria.log": "串口数据",
  "empty.title": "等待串口数据",
  "empty.body": "选择串口并连接后，接收到的数据会实时显示在这里",
  "empty.step1": "选择串口",
  "empty.step2": "设置参数",
  "empty.step3": "开始接收",
  "paused.prefix": "已暂停接收",
  "paused.suffix": "待显示",
  "stat.session": "会话",
  "line.count": "{count} 行",
  "line.countOne": "{count} 行",
  "send.title": "发送",
  "aria.sendFormat": "发送格式",
  "label.lineEnding": "行尾",
  "aria.lineEnding": "行尾符",
  "lineEnding.none": "无",
  "title.repeat": "按设定间隔循环发送",
  "label.repeat": "循环",
  "aria.repeatInterval": "循环间隔（毫秒）",
  "title.repeatInterval": "循环间隔（毫秒）",
  "placeholder.sendText": "输入要发送的文本，支持中文",
  "placeholder.sendHex": "输入十六进制，如 01 03 00 00 00 0A",
  "send.bytes": "{count} 字节",
  "send.bytesOne": "{count} 字节",
  "hint.ctrlEnter": "Ctrl + Enter 发送",
  "hint.history": "Ctrl + ↑/↓ 历史",
  "action.send": "发送",
  "action.stop": "停止",
  "send.sending": "发送中…",
  "footer.local": "本地串口 · 数据不离开设备",
  "status.connecting": "正在连接",
  "status.opening": "正在打开串口…",
  "status.connected": "已连接 {port}",
  "status.metaConnected": "串口已连接",
  "hint.connected": "数据在本地处理，断开后停止接收",
  "toast.portsFound": "发现 {count} 个串口",
  "toast.noPorts": "未发现可用串口",
  "error.refreshPorts": "刷新串口列表失败：{error}",
  "port.noDeviceOption": "未发现串口设备",
  "port.manualTitle": "手动端口",
  "port.manualPlaceholder": "输入端口名称，如 COM3",
  "port.noPortsTitle": "未发现串口",
  "port.noSelectionTitle": "未选择串口",
  "port.noPortsSubtitle": "检查设备连接，或切换手动输入",
  "port.noSelectionSubtitle": "从列表中选择一个串口",
  "port.deviceFallback": "串口设备",
  "port.usbFallback": "USB 串口设备",
  "error.selectPort": "请选择串口",
  "error.enterPort": "请输入串口名称",
  "error.baud": "请输入有效波特率（1–12000000 的整数）",
  "error.dataBits": "请选择有效数据位（5–8）",
  "error.openFailed": "串口未能打开，请检查设备是否被占用",
  "toast.connected": "已连接 {port}",
  "toast.disconnected": "已断开连接",
  "error.hexChars": "包含非十六进制字符",
  "error.hexEven": "十六进制字符个数需为偶数",
  "send.formatError": "格式错误",
  "toast.connectFirst": "请先连接串口",
  "error.sendInvalid": "发送内容无效：{error}",
  "toast.sendInvalid": "发送内容无效",
  "toast.repeatEmpty": "请输入要循环发送的数据",
  "toast.repeatStopped": "发送内容无效，已停止循环",
  "error.noBytes": "串口未写入任何数据",
  "error.sendFailed": "发送失败：{error}",
  "toast.sendFailed": "发送失败",
  "toast.cleared": "已清空接收记录",
  "toast.noExport": "暂无可导出的数据",
  "toast.saved": "日志已保存",
  "error.saveFailed": "保存日志失败：{error}",
  "toast.saveFailed": "保存日志失败",
  "log.title": "串口调试助手 · 会话日志",
  "log.exportedAt": "导出时间：{date}",
  "log.port": "端口：{port}  {frame}",
  "log.received": "接收：{value}",
  "log.sent": "发送：{value}",
  "log.format": "显示格式：{value}",
  "protocol.aria": "调试协议",
  "protocol.serial": "串口",
  "protocol.tcp": "TCP",
  "protocol.udp": "UDP",
  "protocol.websocket": "WebSocket",
  "label.netMode": "模式",
  "net.client": "客户端",
  "net.server": "服务端",
  "label.netAddress": "地址",
  "label.netTarget": "目标地址",
  "label.netListen": "监听地址",
  "aria.netAddress": "网络地址",
  "hint.netAddress": "host:port",
  "hint.tcpAddress": "host:port",
  "hint.udpTarget": "host:port（可选）",
  "hint.wsAddress": "ws://host:port/path",
  "label.localPort": "本地端口",
  "hint.localPort": "0 表示自动分配空闲端口",
  "placeholder.netClient": "127.0.0.1:9000",
  "placeholder.netServer": "0.0.0.0:9000",
  "placeholder.netUdp": "127.0.0.1:9000（可选）",
  "placeholder.netWs": "ws://127.0.0.1:9000/ws",
  "net.noAddress": "未设置地址",
  "net.peers": "{count} 个连接",
  "net.peersOne": "{count} 个连接",
  "status.listening": "正在监听 {addr}",
  "status.metaNetIdle": "选择协议开始调试",
  "hint.connectNet": "连接前请确认目标地址和端口",
  "hint.connectedNet": "网络数据在本机处理，断开后停止接收",
  "empty.netTitle": "等待网络数据",
  "empty.netBody": "连接 TCP、UDP 或 WebSocket 端点后，接收到的数据会实时显示在这里",
  "empty.netStep1": "选择协议",
  "empty.netStep2": "设置地址",
  "empty.netStep3": "开始接收",
  "footer.network": "本地网络 · 数据不离开设备",
  "error.netAddress": "请输入网络地址",
  "error.localPort": "请输入有效的本地端口（0–65535）",
  "log.network": "端点：{protocol} {role}  {local} → {remote}",
  "panel.netSubtitle": "网络与传输参数",
  "error.unknown": "未知错误",
};

const messages: Record<Language, Record<MessageKey, string>> = { en, zh };

function detectLanguage(): Language {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === "zh" || saved === "en") {
      return saved;
    }
  } catch {
    // localStorage can be unavailable in a locked-down webview.
  }
  const preferred = (navigator.language || "en").toLowerCase();
  return preferred.startsWith("zh") ? "zh" : "en";
}

let current: Language = detectLanguage();
const listeners = new Set<(language: Language) => void>();

export function getLanguage(): Language {
  return current;
}

export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  let text: string = messages[current][key] ?? messages.en[key];
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.split(`{${name}}`).join(String(value));
    }
  }
  return text;
}

export function onLanguageChange(listener: (language: Language) => void): void {
  listeners.add(listener);
}

export function applyStaticTranslations(): void {
  document.documentElement.lang = current === "zh" ? "zh-CN" : "en";
  document.title = t("app.title");
  for (const element of Array.from(document.querySelectorAll<HTMLElement>("[data-i18n]"))) {
    element.textContent = t(element.dataset.i18n as MessageKey);
  }
  for (const element of Array.from(document.querySelectorAll<HTMLElement>("[data-i18n-placeholder]"))) {
    (element as HTMLInputElement | HTMLTextAreaElement).placeholder = t(element.dataset.i18nPlaceholder as MessageKey);
  }
  for (const element of Array.from(document.querySelectorAll<HTMLElement>("[data-i18n-title]"))) {
    element.title = t(element.dataset.i18nTitle as MessageKey);
  }
  for (const element of Array.from(document.querySelectorAll<HTMLElement>("[data-i18n-aria-label]"))) {
    element.setAttribute("aria-label", t(element.dataset.i18nAriaLabel as MessageKey));
  }
}

export function setLanguage(next: Language): void {
  if (next !== "zh" && next !== "en") {
    return;
  }
  current = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Ignore storage failures; the switch still applies for this session.
  }
  applyStaticTranslations();
  listeners.forEach((listener) => listener(current));
}

export function countLabel(count: number): string {
  return t(count === 1 ? "line.countOne" : "line.count", { count });
}

export function byteLabel(count: number): string {
  return t(count === 1 ? "send.bytesOne" : "send.bytes", { count });
}

export type { MessageKey };