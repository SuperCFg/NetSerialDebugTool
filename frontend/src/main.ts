import "./style.css";
import { applyStaticTranslations, byteLabel, countLabel, getLanguage, onLanguageChange, setLanguage, t } from "./i18n";
import { Events, Window } from "@wailsio/runtime";
import { NetworkService, SerialService } from "../bindings/serialkit";
import type { NetworkConfig, NetworkDataEvent, NetworkStateEvent, NetworkStatus, PortInfo, SerialConfig, SerialDataEvent, SerialStateEvent, SerialStatus } from "../bindings/serialkit";
import { NetData, NetState, SerialData, SerialState } from "../bindings/events";

type LogView = "text" | "hex";
type SendMode = "text" | "hex";
type Direction = "rx" | "tx";
type ToastKind = "info" | "success" | "error";
type Protocol = "serial" | "tcp" | "udp" | "websocket";
type NetRole = "client" | "server";
type NetProtocol = Exclude<Protocol, "serial">;

interface IncomingChunk {
  dir: Direction;
  bytes: Uint8Array;
  time: number;
  peer: string;
}

interface LogEntry {
  dir: Direction;
  time: number;
  peer: string;
  chunks: Uint8Array[];
  length: number;
  offset: number;
  text: string;
  chars: number;
  newlines: number;
  decoder: TextDecoder;
  updatedAt: number;
  node: HTMLElement | null;
  textNode: Text | null;
}

interface PayloadResult {
  bytes: Uint8Array | null;
  error: string | null;
}

interface PersistedSettings {
  protocol: Protocol;
  port: string;
  manual: boolean;
  manualPort: string;
  baudRate: string;
  dataBits: string;
  parity: string;
  stopBits: string;
  netRole: NetRole;
  netAddresses: Record<NetProtocol, string>;
  netLocalPort: string;
  view: LogView;
  sendMode: SendMode;
  timestamps: boolean;
  autoScroll: boolean;
  lineEnding: string;
  repeatInterval: string;
  dtr: boolean;
  rts: boolean;
  autoReconnect: boolean;
}

interface ReconnectTarget {
  protocol: Protocol;
  serial?: SerialConfig;
  network?: NetworkConfig;
}

const MAX_LOG_BYTES = 4 * 1024 * 1024;
const MAX_LOG_ENTRIES = 6000;
const MAX_PENDING_BYTES = 8 * 1024 * 1024;
const TEXT_MERGE_GAP_MS = 180;
const STATUS_POLL_MS = 800;
const TOAST_MS = 3200;
const SETTINGS_KEY = "serialkit.settings.v1";
const SEND_HISTORY_KEY = "serialkit.sendHistory.v1";
const MAX_SEND_HISTORY = 30;
const AUTO_RECONNECT_MAX_ATTEMPTS = 8;
const AUTO_RECONNECT_BASE_DELAY_MS = 1000;
const AUTO_RECONNECT_MAX_DELAY_MS = 10000;

const state = {
  connected: false,
  connecting: false,
  reconnecting: false,
  autoReconnect: false,
  reconnectAttempt: 0,
  reconnectNextAt: 0,
  manual: false,
  preferredPort: "",
  ports: [] as PortInfo[],
  view: "text" as LogView,
  sendMode: "text" as SendMode,
  protocol: "serial" as Protocol,
  netRole: "client" as NetRole,
  netStatus: null as NetworkStatus | null,
  netAddresses: { tcp: "", udp: "", websocket: "" },
  timestamps: true,
  autoScroll: true,
  paused: false,
  dtr: true,
  rts: true,
  status: null as SerialStatus | null,
  connectedAtMs: 0,
  rxTotal: 0,
  txTotal: 0,
  rxRate: 0,
  rateLastRx: 0,
  rateLastAt: 0,
  sending: false,
  repeatRunning: false,
};

const textEncoder = new TextEncoder();
let entries: LogEntry[] = [];
let incoming: IncomingChunk[] = [];
let pendingChunks: IncomingChunk[] = [];
let pendingBytes = 0;
let totalLogBytes = 0;
let nextOffset = 0;
let flushScheduled = false;
let portsLoading = false;
let pollTimer: number | null = null;
let pollInFlight = false;
let repeatTimer: number | null = null;
let sessionTimer: number | null = null;
let toastTimer: number | null = null;
let settingsReady = false;
let settingsTimer: number | null = null;
let sendHistory: string[] = loadSendHistory();
let sendHistoryIndex = -1;
let sendHistoryDraft = "";
let reconnectTimer: number | null = null;
let reconnectToken = 0;
let reconnectTarget: ReconnectTarget | null = null;
let manualClosePending = false;

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) {
    throw new Error(`界面缺少元素 #${id}`);
  }
  return node as T;
}

const ui = {
  statusPill: byId<HTMLDivElement>("statusPill"),
  statusText: byId<HTMLSpanElement>("statusText"),
  langSwitch: byId<HTMLDivElement>("langSwitch"),
  statusMeta: byId<HTMLDivElement>("statusMeta"),
  refreshBtn: byId<HTMLButtonElement>("refreshBtn"),
  errorBanner: byId<HTMLDivElement>("errorBanner"),
  errorText: byId<HTMLSpanElement>("errorText"),
  errorClose: byId<HTMLButtonElement>("errorClose"),
  protocolSwitch: byId<HTMLDivElement>("protocolSwitch"),
  serialFields: byId<HTMLDivElement>("serialFields"),
  netFields: byId<HTMLDivElement>("netFields"),
  netModeField: byId<HTMLDivElement>("netModeField"),
  netMode: byId<HTMLSelectElement>("netMode"),
  netAddressLabel: byId<HTMLLabelElement>("netAddressLabel"),
  netAddressHint: byId<HTMLSpanElement>("netAddressHint"),
  netAddress: byId<HTMLInputElement>("netAddress"),
  netLocalPortField: byId<HTMLDivElement>("netLocalPortField"),
  netLocalPort: byId<HTMLInputElement>("netLocalPort"),
  netDetail: byId<HTMLDivElement>("netDetail"),
  connectionSubtitle: byId<HTMLParagraphElement>("connectionSubtitle"),
  connectionForm: byId<HTMLDivElement>("connectionForm"),
  manualToggle: byId<HTMLButtonElement>("manualToggle"),
  portSelectShell: byId<HTMLDivElement>("portSelectShell"),
  portSelect: byId<HTMLSelectElement>("portSelect"),
  manualPort: byId<HTMLInputElement>("manualPort"),
  portDetail: byId<HTMLDivElement>("portDetail"),
  baudRate: byId<HTMLInputElement>("baudRate"),
  dataBits: byId<HTMLSelectElement>("dataBits"),
  parity: byId<HTMLSelectElement>("parity"),
  stopBits: byId<HTMLSelectElement>("stopBits"),
  dtrToggle: byId<HTMLButtonElement>("dtrToggle"),
  rtsToggle: byId<HTMLButtonElement>("rtsToggle"),
  ctsChip: byId<HTMLSpanElement>("ctsChip"),
  dsrChip: byId<HTMLSpanElement>("dsrChip"),
  dcdChip: byId<HTMLSpanElement>("dcdChip"),
  riChip: byId<HTMLSpanElement>("riChip"),
  connectBtn: byId<HTMLButtonElement>("connectBtn"),
  connectHint: byId<HTMLParagraphElement>("connectHint"),
  autoReconnectToggle: byId<HTMLInputElement>("autoReconnectToggle"),
  liveBadge: byId<HTMLSpanElement>("liveBadge"),
  liveText: byId<HTMLSpanElement>("liveText"),
  viewToggle: byId<HTMLDivElement>("viewToggle"),
  timestampBtn: byId<HTMLButtonElement>("timestampBtn"),
  autoScrollBtn: byId<HTMLButtonElement>("autoScrollBtn"),
  pauseBtn: byId<HTMLButtonElement>("pauseBtn"),
  clearBtn: byId<HTMLButtonElement>("clearBtn"),
  exportBtn: byId<HTMLButtonElement>("exportBtn"),
  consoleScroll: byId<HTMLDivElement>("consoleScroll"),
  log: byId<HTMLDivElement>("log"),
  emptyState: byId<HTMLDivElement>("emptyState"),
  emptyTitle: byId<HTMLHeadingElement>("emptyTitle"),
  emptyBody: byId<HTMLParagraphElement>("emptyBody"),
  emptyStep1: byId<HTMLSpanElement>("emptyStep1"),
  emptyStep2: byId<HTMLSpanElement>("emptyStep2"),
  emptyStep3: byId<HTMLSpanElement>("emptyStep3"),
  footerLocal: byId<HTMLSpanElement>("footerLocal"),
  pausedOverlay: byId<HTMLDivElement>("pausedOverlay"),
  pausedBytes: byId<HTMLElement>("pausedBytes"),
  rxBytes: byId<HTMLElement>("rxBytes"),
  txBytes: byId<HTMLElement>("txBytes"),
  rxRate: byId<HTMLElement>("rxRate"),
  sessionTime: byId<HTMLElement>("sessionTime"),
  lineCount: byId<HTMLSpanElement>("lineCount"),
  sendModeToggle: byId<HTMLDivElement>("sendModeToggle"),
  lineEnding: byId<HTMLSelectElement>("lineEnding"),
  repeatToggle: byId<HTMLInputElement>("repeatToggle"),
  repeatInterval: byId<HTMLInputElement>("repeatInterval"),
  sendInput: byId<HTMLTextAreaElement>("sendInput"),
  sendByteCount: byId<HTMLSpanElement>("sendByteCount"),
  sendEncoding: byId<HTMLSpanElement>("sendEncoding"),
  sendBtn: byId<HTMLButtonElement>("sendBtn"),
  sendBtnText: byId<HTMLSpanElement>("sendBtnText"),
  toast: byId<HTMLDivElement>("toast"),
  toastMessage: byId<HTMLSpanElement>("toastMessage"),
};

function loadPersistedSettings(): Partial<PersistedSettings> | null {
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Partial<PersistedSettings>) : null;
  } catch {
    return null;
  }
}

function textOr(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function boolOr(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function applyPersistedSettings(saved: Partial<PersistedSettings>): void {
  if (saved.protocol === "serial" || saved.protocol === "tcp" || saved.protocol === "udp" || saved.protocol === "websocket") {
    state.protocol = saved.protocol;
  }
  if (saved.netRole === "client" || saved.netRole === "server") {
    state.netRole = saved.netRole;
  }
  state.manual = boolOr(saved.manual, false);
  state.view = saved.view === "hex" ? "hex" : "text";
  state.sendMode = saved.sendMode === "hex" ? "hex" : "text";
  state.timestamps = boolOr(saved.timestamps, state.timestamps);
  state.autoScroll = boolOr(saved.autoScroll, state.autoScroll);
  state.dtr = boolOr(saved.dtr, state.dtr);
  state.rts = boolOr(saved.rts, state.rts);
  state.autoReconnect = boolOr(saved.autoReconnect, state.autoReconnect);
  ui.autoReconnectToggle.checked = state.autoReconnect;
  state.preferredPort = textOr(saved.port, "");
  const addresses = saved.netAddresses;
  state.netAddresses = {
    tcp: textOr(addresses?.tcp, ""),
    udp: textOr(addresses?.udp, ""),
    websocket: textOr(addresses?.websocket, ""),
  };
  if (saved.baudRate) {
    ui.baudRate.value = saved.baudRate;
  }
  if (saved.dataBits) {
    ui.dataBits.value = saved.dataBits;
  }
  if (saved.parity) {
    ui.parity.value = saved.parity;
  }
  if (saved.stopBits) {
    ui.stopBits.value = saved.stopBits;
  }
  if (saved.lineEnding) {
    ui.lineEnding.value = saved.lineEnding;
  }
  if (saved.repeatInterval) {
    ui.repeatInterval.value = saved.repeatInterval;
  }
  if (saved.manualPort) {
    ui.manualPort.value = saved.manualPort;
  }
  if (saved.netLocalPort) {
    ui.netLocalPort.value = saved.netLocalPort;
  }
  ui.netMode.value = state.netRole;
  ui.manualPort.hidden = !state.manual;
  ui.portSelectShell.hidden = state.manual;
  ui.manualToggle.textContent = state.manual ? t("action.manualList") : t("action.manualInput");
  if (state.protocol !== "serial") {
    ui.netAddress.value = state.netAddresses[state.protocol] || defaultNetAddress(state.protocol, state.netRole);
    if (!ui.netLocalPort.value.trim()) {
      ui.netLocalPort.value = "9000";
    }
  }
  setProtocol(state.protocol, false);
}

function collectSettings(): PersistedSettings {
  if (state.protocol !== "serial") {
    state.netAddresses[state.protocol] = ui.netAddress.value;
  }
  return {
    protocol: state.protocol,
    port: state.preferredPort || ui.portSelect.value,
    manual: state.manual,
    manualPort: ui.manualPort.value,
    baudRate: ui.baudRate.value,
    dataBits: ui.dataBits.value,
    parity: ui.parity.value,
    stopBits: ui.stopBits.value,
    netRole: state.netRole,
    netAddresses: { ...state.netAddresses },
    netLocalPort: ui.netLocalPort.value,
    view: state.view,
    sendMode: state.sendMode,
    timestamps: state.timestamps,
    autoScroll: state.autoScroll,
    lineEnding: ui.lineEnding.value,
    repeatInterval: ui.repeatInterval.value,
    dtr: state.dtr,
    rts: state.rts,
    autoReconnect: state.autoReconnect,
  };
}

function saveSettingsNow(): void {
  if (!settingsReady) {
    return;
  }
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(collectSettings()));
  } catch {
    // Storage can be unavailable; the session still works.
  }
}

function scheduleSaveSettings(): void {
  if (!settingsReady) {
    return;
  }
  if (settingsTimer !== null) {
    window.clearTimeout(settingsTimer);
  }
  settingsTimer = window.setTimeout(() => {
    settingsTimer = null;
    saveSettingsNow();
  }, 250);
}

function loadSendHistory(): string[] {
  try {
    const raw = window.localStorage.getItem(SEND_HISTORY_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0).slice(0, MAX_SEND_HISTORY);
  } catch {
    return [];
  }
}

function saveSendHistory(): void {
  try {
    window.localStorage.setItem(SEND_HISTORY_KEY, JSON.stringify(sendHistory));
  } catch {
    // Ignore storage failures.
  }
}

function recordSendHistory(value: string): void {
  if (!value.trim()) {
    return;
  }
  sendHistory = [value, ...sendHistory.filter((item) => item !== value)].slice(0, MAX_SEND_HISTORY);
  saveSendHistory();
  sendHistoryIndex = -1;
  sendHistoryDraft = ui.sendInput.value;
}

function cycleSendHistory(direction: 1 | -1): void {
  if (sendHistory.length === 0) {
    return;
  }
  if (sendHistoryIndex === -1) {
    sendHistoryDraft = ui.sendInput.value;
  }
  let next = sendHistoryIndex;
  if (direction === 1) {
    next = Math.min(sendHistory.length - 1, sendHistoryIndex + 1);
  } else {
    next = Math.max(-1, sendHistoryIndex - 1);
  }
  if (next === sendHistoryIndex) {
    return;
  }
  sendHistoryIndex = next;
  const value = next === -1 ? sendHistoryDraft : sendHistory[next];
  ui.sendInput.value = value;
  ui.sendInput.setSelectionRange(value.length, value.length);
  refreshSendState();
}

function init(): void {
  applyStaticTranslations();
  updateLanguageSwitch();
  const savedSettings = loadPersistedSettings();
  if (savedSettings) {
    applyPersistedSettings(savedSettings);
  } else {
    setProtocol("serial", false);
  }
  onLanguageChange(() => {
    updateLanguageSwitch();
    void syncBackendLanguage();
    renderLocalizedUI();
  });
  syncViewUI();
  syncSendModeUI();
  updateTimestampButton();
  updateAutoScrollButton();
  updatePauseButton();
  syncLiveBadge();
  syncPauseOverlay();
  syncSignalUI();
  updateConnectionUI();
  updateStatsDom();
  updateLineCount();
  updateEmptyState();
  bindEvents();
  settingsReady = true;
  window.addEventListener("beforeunload", saveSettingsNow);
  startSessionTimer();
  void bootstrapBackend();
}

async function syncBackendLanguage(): Promise<void> {
  try {
    await Promise.all([SerialService.SetLanguage(getLanguage()), NetworkService.SetLanguage(getLanguage())]);
  } catch {
    // Keep the backend language if the runtime is still starting.
  }
}

async function bootstrapBackend(): Promise<void> {
  await syncBackendLanguage();
  await Promise.all([refreshPorts(false), loadInitialStatus()]);
}

function updateLanguageSwitch(): void {
  for (const button of Array.from(ui.langSwitch.querySelectorAll<HTMLButtonElement>("button[data-lang]"))) {
    const active = button.dataset.lang === getLanguage();
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  void Window.SetTitle(t("app.title")).catch(() => undefined);
}

function renderLocalizedUI(): void {
  syncViewUI();
  syncSendModeUI();
  updateTimestampButton();
  updateAutoScrollButton();
  updatePauseButton();
  syncLiveBadge();
  syncPauseOverlay();
  updateConnectionUI();
  renderPortDetail();
  updateProtocolUI();
  updateLineCount();
}

function bindEvents(): void {
  ui.refreshBtn.addEventListener("click", () => {
    void refreshPorts(true);
  });
  ui.protocolSwitch.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-protocol]");
    if (!button) {
      return;
    }
    const protocol = button.dataset.protocol;
    if (protocol === "serial" || protocol === "tcp" || protocol === "udp" || protocol === "websocket") {
      setProtocol(protocol);
      scheduleSaveSettings();
    }
  });
  ui.netMode.addEventListener("change", () => {
    onNetRoleChange();
    scheduleSaveSettings();
  });
  ui.netAddress.addEventListener("input", () => {
    updateNetDetail();
    scheduleSaveSettings();
  });
  ui.netLocalPort.addEventListener("input", () => {
    updateNetDetail();
    scheduleSaveSettings();
  });
  ui.langSwitch.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-lang]");
    if (!button) {
      return;
    }
    const language = button.dataset.lang;
    if (language === "zh" || language === "en") {
      setLanguage(language);
    }
  });
  ui.manualToggle.addEventListener("click", toggleManual);
  ui.manualPort.addEventListener("input", () => {
    renderPortDetail();
    scheduleSaveSettings();
  });
  ui.portSelect.addEventListener("change", () => {
    state.preferredPort = ui.portSelect.value;
    renderPortDetail();
    scheduleSaveSettings();
  });
  ui.connectionForm.addEventListener("input", scheduleSaveSettings);
  ui.connectionForm.addEventListener("change", scheduleSaveSettings);
  ui.connectBtn.addEventListener("click", () => {
    void toggleConnection();
  });
  ui.autoReconnectToggle.addEventListener("change", () => {
    setAutoReconnect(ui.autoReconnectToggle.checked);
  });
  ui.connectionForm.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") {
      return;
    }
    const target = event.target as HTMLElement;
    if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLSelectElement)) {
      return;
    }
    if (state.connected || state.connecting || state.reconnecting) {
      return;
    }
    event.preventDefault();
    void connect();
  });
  ui.dtrToggle.addEventListener("click", () => {
    void toggleLine("dtr");
  });
  ui.rtsToggle.addEventListener("click", () => {
    void toggleLine("rts");
  });
  ui.viewToggle.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-view]");
    if (!button) {
      return;
    }
    const view = button.dataset.view;
    if (view === "text" || view === "hex") {
      setView(view);
    }
  });
  ui.sendModeToggle.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-mode]");
    if (!button) {
      return;
    }
    const mode = button.dataset.mode;
    if (mode === "text" || mode === "hex") {
      setSendMode(mode);
    }
  });
  ui.timestampBtn.addEventListener("click", toggleTimestamp);
  ui.autoScrollBtn.addEventListener("click", toggleAutoScroll);
  ui.pauseBtn.addEventListener("click", togglePause);
  ui.clearBtn.addEventListener("click", clearLog);
  ui.exportBtn.addEventListener("click", () => {
    void exportLog();
  });
  ui.lineEnding.addEventListener("change", () => {
    refreshSendState();
    scheduleSaveSettings();
  });
  ui.repeatToggle.addEventListener("change", () => {
    if (ui.repeatToggle.checked) {
      startRepeat();
    } else {
      stopRepeat();
    }
  });
  ui.repeatInterval.addEventListener("change", () => {
    const value = repeatIntervalMs();
    ui.repeatInterval.value = String(value);
    scheduleSaveSettings();
    if (state.repeatRunning) {
      scheduleRepeat();
    }
  });
  ui.sendInput.addEventListener("input", () => {
    sendHistoryIndex = -1;
    sendHistoryDraft = ui.sendInput.value;
    refreshSendState();
  });
  ui.sendInput.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      if (state.repeatRunning) {
        stopRepeat();
      }
      void sendOnce();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      cycleSendHistory(event.key === "ArrowUp" ? 1 : -1);
    }
  });
  ui.sendBtn.addEventListener("click", () => {
    if (state.repeatRunning) {
      stopRepeat();
    } else {
      void sendOnce();
    }
  });
  ui.errorClose.addEventListener("click", clearError);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && state.connected) {
      void pollStatus();
    }
  });
}

function protocolLabel(protocol: Protocol): string {
  switch (protocol) {
    case "tcp":
      return t("protocol.tcp");
    case "udp":
      return t("protocol.udp");
    case "websocket":
      return t("protocol.websocket");
    default:
      return t("protocol.serial");
  }
}

function netRoleLabel(role: NetRole): string {
  return role === "server" ? t("net.server") : t("net.client");
}

function defaultNetAddress(protocol: NetProtocol, role: NetRole): string {
  if (protocol === "udp") {
    return "";
  }
  if (protocol === "websocket") {
    return role === "server" ? "ws://0.0.0.0:9000/ws" : "ws://127.0.0.1:9000/ws";
  }
  return role === "server" ? "0.0.0.0:9000" : "127.0.0.1:9000";
}

function netAddressMeta(): { label: string; hint: string; placeholder: string } {
  if (state.protocol === "udp") {
    return { label: t("label.netTarget"), hint: t("hint.udpTarget"), placeholder: t("placeholder.netUdp") };
  }
  if (state.protocol === "websocket") {
    return { label: t("label.netAddress"), hint: t("hint.wsAddress"), placeholder: t("placeholder.netWs") };
  }
  return {
    label: state.netRole === "server" ? t("label.netListen") : t("label.netAddress"),
    hint: t("hint.tcpAddress"),
    placeholder: state.netRole === "server" ? t("placeholder.netServer") : t("placeholder.netClient"),
  };
}

function setProtocol(next: Protocol, initialize = false): void {
  if (!initialize && (state.connected || state.connecting)) {
    return;
  }
  if (next === state.protocol && !initialize) {
    updateProtocolUI();
    return;
  }
  if (state.protocol !== "serial") {
    state.netAddresses[state.protocol] = ui.netAddress.value;
  }
  if (!state.reconnecting) {
    reconnectTarget = null;
  }
  state.protocol = next;
  if (next !== "serial") {
    const saved = state.netAddresses[next];
    ui.netAddress.value = saved || defaultNetAddress(next, state.netRole);
    if (!ui.netLocalPort.value.trim()) {
      ui.netLocalPort.value = "9000";
    }
  }
  updateProtocolUI();
  updateConnectionUI();
  scheduleSaveSettings();
}

function onNetRoleChange(): void {
  if (state.connected || state.connecting) {
    ui.netMode.value = state.netRole;
    return;
  }
  state.netRole = ui.netMode.value === "server" ? "server" : "client";
  if (state.protocol !== "serial" && state.protocol !== "udp") {
    const address = defaultNetAddress(state.protocol, state.netRole);
    ui.netAddress.value = address;
    state.netAddresses[state.protocol] = address;
  }
  updateProtocolUI();
  updateConnectionUI();
}

function updateProtocolUI(): void {
  const serial = state.protocol === "serial";
  ui.serialFields.hidden = !serial;
  ui.netFields.hidden = serial;
  ui.refreshBtn.hidden = !serial;
  ui.netModeField.hidden = state.protocol === "udp";
  ui.netLocalPortField.hidden = state.protocol !== "udp";
  ui.connectionSubtitle.textContent = serial ? t("panel.connectionSubtitle") : t("panel.netSubtitle");
  for (const button of Array.from(ui.protocolSwitch.querySelectorAll<HTMLButtonElement>("button[data-protocol]"))) {
    const active = button.dataset.protocol === state.protocol;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  const meta = netAddressMeta();
  ui.netAddressLabel.textContent = meta.label;
  ui.netAddressHint.textContent = meta.hint;
  ui.netAddress.placeholder = meta.placeholder;
  ui.netMode.value = state.netRole;
  ui.emptyTitle.textContent = serial ? t("empty.title") : t("empty.netTitle");
  ui.emptyBody.textContent = serial ? t("empty.body") : t("empty.netBody");
  ui.emptyStep1.textContent = serial ? t("empty.step1") : t("empty.netStep1");
  ui.emptyStep2.textContent = serial ? t("empty.step2") : t("empty.netStep2");
  ui.emptyStep3.textContent = serial ? t("empty.step3") : t("empty.netStep3");
  ui.footerLocal.textContent = serial ? t("footer.local") : t("footer.network");
  updateNetDetail();
}

function updateNetDetail(): void {
  if (state.protocol === "serial") {
    ui.netDetail.replaceChildren();
    return;
  }
  const title = document.createElement("div");
  title.className = "port-detail-title";
  const subtitle = document.createElement("div");
  subtitle.className = "port-detail-sub";
  const role = state.protocol === "udp" ? "" : netRoleLabel(state.netRole);
  title.textContent = role ? `${protocolLabel(state.protocol)} · ${role}` : protocolLabel(state.protocol);
  const address = ui.netAddress.value.trim();
  const local = state.protocol === "udp" ? `${t("label.localPort")} ${ui.netLocalPort.value.trim() || "0"}` : "";
  subtitle.textContent = [address || t("net.noAddress"), local].filter(Boolean).join(" · ");
  ui.netDetail.replaceChildren(title, subtitle);
}

async function loadInitialStatus(): Promise<void> {
  try {
    const status = await SerialService.GetStatus();
    state.status = status;
    if (status.connected) {
      applyStatus(status);
    } else {
      state.dtr = status.dtr;
      state.rts = status.rts;
      syncSignalUI(status);
    }
  } catch {
    // The Wails runtime may still be starting up.
  }
}

async function refreshPorts(notify: boolean): Promise<void> {
  if (portsLoading || state.connected || state.connecting) {
    return;
  }
  portsLoading = true;
  ui.refreshBtn.classList.add("is-spinning");
  updateConnectionUI();
  try {
    const list = await SerialService.ListPorts();
    state.ports = list ?? [];
    fillPortOptions();
    if (notify) {
      if (state.ports.length > 0) {
        toast(t("toast.portsFound", { count: state.ports.length }), "success");
      } else {
        toast(t("toast.noPorts"), "info");
      }
    }
  } catch (error) {
    state.ports = [];
    fillPortOptions();
    if (!state.connected) {
      showError(t("error.refreshPorts", { error: errorMessage(error) }));
    }
  } finally {
    portsLoading = false;
    ui.refreshBtn.classList.remove("is-spinning");
    updateConnectionUI();
  }
}

function fillPortOptions(): void {
  const previous = ui.portSelect.value;
  if (state.ports.length === 0) {
    const option = new Option(t("port.noDeviceOption"), "");
    option.disabled = true;
    ui.portSelect.replaceChildren(option);
    ui.portSelect.value = "";
    ui.portSelect.disabled = true;
    renderPortDetail();
    return;
  }
  const fragment = document.createDocumentFragment();
  for (const port of state.ports) {
    const option = new Option(`${port.name}  ${portDescription(port)}`.trim(), port.name);
    option.title = portDescription(port) || port.name;
    fragment.append(option);
  }
  ui.portSelect.replaceChildren(fragment);
  if (state.ports.some((port) => port.name === previous)) {
    ui.portSelect.value = previous;
  } else if (state.preferredPort && state.ports.some((port) => port.name === state.preferredPort)) {
    ui.portSelect.value = state.preferredPort;
  } else {
    const preferred = state.ports.find((port) => port.isUsb) ?? state.ports[0];
    ui.portSelect.value = preferred.name;
  }
  ui.portSelect.disabled = false;
  state.preferredPort = ui.portSelect.value;
  renderPortDetail();
}

function renderPortDetail(): void {
  ui.portDetail.replaceChildren();
  const title = document.createElement("div");
  title.className = "port-detail-title";
  const subtitle = document.createElement("div");
  subtitle.className = "port-detail-sub";
  const tags = document.createElement("div");
  tags.className = "port-tags";

  if (state.manual) {
    const value = ui.manualPort.value.trim();
    title.textContent = t("port.manualTitle");
    subtitle.textContent = value || t("port.manualPlaceholder");
    ui.portDetail.append(title, subtitle);
    return;
  }

  const selected = state.ports.find((port) => port.name === ui.portSelect.value);
  if (!selected) {
    title.textContent = state.ports.length === 0 ? t("port.noPortsTitle") : t("port.noSelectionTitle");
    subtitle.textContent = state.ports.length === 0 ? t("port.noPortsSubtitle") : t("port.noSelectionSubtitle");
    ui.portDetail.append(title, subtitle);
    return;
  }

  title.textContent = `${selected.name} · ${portDescription(selected)}`;
  subtitle.textContent = selected.manufacturer || (selected.isUsb ? t("port.usbFallback") : t("port.deviceFallback"));
  if (selected.isUsb) {
    tags.append(portTag("USB", "tag usb"));
  }
  if (selected.vid || selected.pid) {
    const ids: string[] = [];
    if (selected.vid) {
      ids.push(`VID ${selected.vid}`);
    }
    if (selected.pid) {
      ids.push(`PID ${selected.pid}`);
    }
    tags.append(portTag(ids.join(" · ")));
  }
  if (selected.serialNumber) {
    const short = selected.serialNumber.length > 20 ? `${selected.serialNumber.slice(0, 20)}…` : selected.serialNumber;
    const tag = portTag(`SN ${short}`);
    tag.title = selected.serialNumber;
    tags.append(tag);
  }
  ui.portDetail.append(title, subtitle);
  if (tags.childElementCount > 0) {
    ui.portDetail.append(tags);
  }
}

function portDescription(port: PortInfo): string {
  const description = (port.description || "").trim();
  if (description === "USB 串口设备" || description === "USB serial device") {
    return t("port.usbFallback");
  }
  if (!description || description === "串口设备" || description === "Serial port") {
    return port.isUsb ? t("port.usbFallback") : t("port.deviceFallback");
  }
  return description;
}

function portTag(text: string, className = "tag"): HTMLSpanElement {
  const tag = document.createElement("span");
  tag.className = className;
  tag.textContent = text;
  return tag;
}

function toggleManual(): void {
  if (state.connected || state.connecting) {
    return;
  }
  state.manual = !state.manual;
  ui.portSelectShell.hidden = state.manual;
  ui.manualPort.hidden = !state.manual;
  ui.manualToggle.textContent = state.manual ? t("action.manualList") : t("action.manualInput");
  if (state.manual) {
    if (!ui.manualPort.value.trim()) {
      const current = ui.portSelect.value.trim();
      ui.manualPort.value = current || "COM3";
    }
    ui.manualPort.focus();
    ui.manualPort.select();
  } else {
    const manual = ui.manualPort.value.trim();
    if (state.ports.some((port) => port.name === manual)) {
      ui.portSelect.value = manual;
    }
  }
  renderPortDetail();
  updateConnectionUI();
  scheduleSaveSettings();
}

function currentPortName(): string {
  return state.manual ? ui.manualPort.value.trim() : ui.portSelect.value.trim();
}

async function toggleConnection(): Promise<void> {
  if (state.reconnecting) {
    cancelAutoReconnect(true);
    return;
  }
  if (state.connecting) {
    return;
  }
  if (state.connected) {
    await disconnect();
    return;
  }
  await connect();
}

async function connect(): Promise<void> {
  if (state.connected || state.connecting || state.reconnecting) {
    return;
  }
  if (state.protocol !== "serial") {
    await connectNetwork();
    return;
  }
  clearError();
  const port = currentPortName();
  if (!port) {
    showError(state.manual ? t("error.enterPort") : t("error.selectPort"));
    return;
  }
  const baudRate = Number(ui.baudRate.value);
  if (!Number.isInteger(baudRate) || baudRate < 1 || baudRate > 12000000) {
    showError(t("error.baud"));
    ui.baudRate.focus();
    return;
  }
  const dataBits = Number(ui.dataBits.value);
  if (!Number.isInteger(dataBits) || dataBits < 5 || dataBits > 8) {
    showError(t("error.dataBits"));
    return;
  }
  const config: SerialConfig = {
    port,
    baudRate,
    dataBits,
    parity: ui.parity.value,
    stopBits: ui.stopBits.value,
  };
  manualClosePending = false;
  reconnectTarget = { protocol: "serial", serial: config };
  state.connecting = true;
  updateConnectionUI();
  try {
    const status = await SerialService.OpenPort(config);
    if (!status.connected) {
      throw new Error(t("error.openFailed"));
    }
    applyStatus(status);
    toast(t("toast.connected", { port: status.port }), "success");
  } catch (error) {
    const message = errorMessage(error);
    state.connecting = false;
    state.connected = false;
    updateConnectionUI();
    showError(message);
    toast(message, "error");
  } finally {
    state.connecting = false;
    updateConnectionUI();
  }
}

async function connectNetwork(): Promise<void> {
  if (state.connected || state.connecting || state.reconnecting) {
    return;
  }
  clearError();
  const address = ui.netAddress.value.trim();
  if (!address && state.protocol !== "udp") {
    showError(t("error.netAddress"));
    ui.netAddress.focus();
    return;
  }
  const localPort = state.protocol === "udp" ? Number(ui.netLocalPort.value) : 0;
  if (state.protocol === "udp" && (!Number.isInteger(localPort) || localPort < 0 || localPort > 65535)) {
    showError(t("error.localPort"));
    ui.netLocalPort.focus();
    return;
  }
  const config: NetworkConfig = {
    protocol: state.protocol,
    role: state.netRole,
    address,
    localPort,
  };
  manualClosePending = false;
  reconnectTarget = { protocol: state.protocol, network: config };
  state.connecting = true;
  updateConnectionUI();
  try {
    const status = await NetworkService.Open(config);
    if (!status.connected) {
      throw new Error(t("error.openFailed"));
    }
    applyNetworkStatus(status);
    toast(t("toast.connected", { port: status.remoteAddr || status.localAddr || address }), "success");
  } catch (error) {
    const message = errorMessage(error);
    state.connecting = false;
    state.connected = false;
    updateConnectionUI();
    showError(message);
    toast(message, "error");
  } finally {
    state.connecting = false;
    updateConnectionUI();
  }
}

async function disconnect(): Promise<void> {
  stopRepeat();
  cancelAutoReconnect(false);
  manualClosePending = true;
  reconnectTarget = null;
  let failed = false;
  try {
    if (state.protocol === "serial") {
      await SerialService.ClosePort();
    } else {
      await NetworkService.Close();
    }
  } catch (error) {
    failed = true;
    showError(errorMessage(error));
  }
  applyDisconnectedState();
  if (!failed) {
    toast(t("toast.disconnected"), "info");
  }
  window.setTimeout(() => {
    manualClosePending = false;
  }, 1200);
}

function applyStatus(status: SerialStatus, message?: string): void {
  const wasConnected = state.connected;
  const wasReconnecting = state.reconnecting;
  const previousConnectedAt = state.connectedAtMs;
  state.status = status;

  if (status.connected) {
    if (wasReconnecting) {
      resetReconnectTracking();
    }
    const newSession = wasReconnecting || !wasConnected || previousConnectedAt !== status.connectedAt;
    state.connected = true;
    state.connecting = false;
    state.connectedAtMs = wasReconnecting ? Date.now() : status.connectedAt || Date.now();
    if (newSession) {
      state.rxTotal = status.rxBytes;
      state.txTotal = status.txBytes;
      state.rateLastRx = status.rxBytes;
      state.rateLastAt = Date.now();
      state.rxRate = 0;
      state.paused = false;
      discardPending();
    } else {
      state.rxTotal = Math.max(state.rxTotal, status.rxBytes);
      state.txTotal = Math.max(state.txTotal, status.txBytes);
    }
    state.dtr = status.dtr;
    state.rts = status.rts;
    syncConfigFromStatus(status);
    syncSignalUI(status);
    updateConnectionUI();
    updateStatsDom();
    startPolling();
    if (wasReconnecting) {
      clearError();
      toast(t("toast.reconnected"), "success");
    } else if (message) {
      showError(message);
      toast(message, "error");
    }
    return;
  }

  applyDisconnectedState();
  syncSignalUI(status);
  if (message) {
    showError(message);
    toast(message, "error");
    maybeStartAutoReconnect(message);
  }
}

function applyNetworkStatus(status: NetworkStatus, message?: string): void {
  const wasConnected = state.connected;
  const wasReconnecting = state.reconnecting;
  const previousConnectedAt = state.connectedAtMs;
  state.netStatus = status;
  if (status.connected) {
    if (wasReconnecting) {
      resetReconnectTracking();
    }
    const newSession = wasReconnecting || !wasConnected || previousConnectedAt !== status.connectedAt;
    state.connected = true;
    state.connecting = false;
    state.status = null;
    state.connectedAtMs = wasReconnecting ? Date.now() : status.connectedAt || Date.now();
    if (newSession) {
      state.rxTotal = status.rxBytes;
      state.txTotal = status.txBytes;
      state.rateLastRx = status.rxBytes;
      state.rateLastAt = Date.now();
      state.rxRate = 0;
      state.paused = false;
      discardPending();
    } else {
      state.rxTotal = Math.max(state.rxTotal, status.rxBytes);
      state.txTotal = Math.max(state.txTotal, status.txBytes);
    }
    updateConnectionUI();
    updateStatsDom();
    startPolling();
    if (wasReconnecting) {
      clearError();
      toast(t("toast.reconnected"), "success");
    } else if (message) {
      showError(message);
      toast(message, "error");
    }
    return;
  }
  applyDisconnectedState();
  if (message) {
    showError(message);
    toast(message, "error");
    maybeStartAutoReconnect(message);
  }
}

function applyDisconnectedState(): void {
  if (state.paused) {
    state.paused = false;
    flushPending();
  }
  state.connected = false;
  state.connecting = false;
  state.connectedAtMs = 0;
  state.rxRate = 0;
  pendingChunks = [];
  pendingBytes = 0;
  stopPolling();
  stopRepeat();
  syncSignalUI();
  syncLiveBadge();
  syncPauseOverlay();
  updatePauseButton();
  updateConnectionUI();
  updateStatsDom();
}

function clearReconnectTimer(): void {
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function resetReconnectTracking(): void {
  clearReconnectTimer();
  reconnectToken += 1;
  state.reconnecting = false;
  state.reconnectAttempt = 0;
  state.reconnectNextAt = 0;
}

function cancelAutoReconnect(notify: boolean): void {
  if (!state.reconnecting) {
    return;
  }
  resetReconnectTracking();
  reconnectTarget = null;
  state.connecting = false;
  updateConnectionUI();
  if (notify) {
    toast(t("toast.reconnectCancelled"), "info");
  }
}

function stopAutoReconnectAfterFailure(): void {
  resetReconnectTracking();
  reconnectTarget = null;
  state.connecting = false;
  updateConnectionUI();
  const message = t("error.reconnectFailed");
  showError(message);
  toast(message, "error");
}

function scheduleReconnectAttempt(): void {
  if (!state.reconnecting) {
    return;
  }
  if (state.reconnectAttempt >= AUTO_RECONNECT_MAX_ATTEMPTS) {
    stopAutoReconnectAfterFailure();
    return;
  }
  state.reconnectAttempt += 1;
  const delay = Math.min(
    AUTO_RECONNECT_MAX_DELAY_MS,
    AUTO_RECONNECT_BASE_DELAY_MS * 2 ** (state.reconnectAttempt - 1),
  );
  state.reconnectNextAt = Date.now() + delay;
  clearReconnectTimer();
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null;
    void runReconnectAttempt();
  }, delay);
  updateConnectionUI();
}

async function runReconnectAttempt(): Promise<void> {
  const target = reconnectTarget;
  if (!state.reconnecting || !target) {
    return;
  }
  const token = reconnectToken;
  state.connecting = true;
  state.reconnectNextAt = 0;
  updateConnectionUI();
  try {
    if (target.protocol === "serial" && target.serial) {
      try {
        const ports = await SerialService.ListPorts();
        if (token !== reconnectToken) {
          return;
        }
        if (ports) {
          state.ports = ports;
          fillPortOptions();
        }
      } catch {
        // Opening the saved port may still work while enumeration is catching up.
      }
      if (token !== reconnectToken) {
        return;
      }
      const status = await SerialService.OpenPort(target.serial);
      if (token !== reconnectToken) {
        return;
      }
      if (!status.connected) {
        throw new Error(t("error.openFailed"));
      }
      applyStatus(status);
      return;
    }
    if (target.network) {
      const status = await NetworkService.Open(target.network);
      if (token !== reconnectToken) {
        return;
      }
      if (!status.connected) {
        throw new Error(t("error.openFailed"));
      }
      applyNetworkStatus(status);
      return;
    }
    throw new Error(t("error.reconnectFailed"));
  } catch {
    if (token !== reconnectToken) {
      return;
    }
    state.connecting = false;
    if (state.connected) {
      return;
    }
    if (state.reconnectAttempt >= AUTO_RECONNECT_MAX_ATTEMPTS) {
      stopAutoReconnectAfterFailure();
    } else {
      scheduleReconnectAttempt();
    }
  } finally {
    if (token === reconnectToken && state.reconnecting && !state.connected) {
      state.connecting = false;
      updateConnectionUI();
    }
  }
}

function maybeStartAutoReconnect(message: string): void {
  if (!state.autoReconnect || state.reconnecting || manualClosePending || !message || !reconnectTarget) {
    return;
  }
  state.reconnecting = true;
  state.reconnectAttempt = 0;
  state.reconnectNextAt = 0;
  reconnectToken += 1;
  scheduleReconnectAttempt();
}

function updateReconnectCountdown(): void {
  if (!state.reconnecting) {
    return;
  }
  if (state.connecting) {
    ui.statusMeta.textContent = t("status.reconnectOpening");
    return;
  }
  const remaining = Math.max(1, Math.ceil((state.reconnectNextAt - Date.now()) / 1000));
  ui.statusMeta.textContent = t("status.reconnectDelay", { seconds: remaining });
}

function setAutoReconnect(enabled: boolean): void {
  state.autoReconnect = enabled;
  ui.autoReconnectToggle.checked = enabled;
  scheduleSaveSettings();
  if (!enabled) {
    cancelAutoReconnect(false);
  }
}

function updateConnectionUI(): void {
  const connected = state.connected;
  const busy = connected || state.connecting || state.reconnecting;
  const serial = state.protocol === "serial";
  ui.statusPill.classList.toggle("is-connected", connected);
  ui.statusPill.classList.toggle("is-reconnecting", state.reconnecting);
  if (state.reconnecting) {
    ui.statusText.textContent = t("status.reconnecting", {
      attempt: state.reconnectAttempt,
      max: AUTO_RECONNECT_MAX_ATTEMPTS,
    });
    updateReconnectCountdown();
  } else if (state.connecting) {
    ui.statusText.textContent = t("status.connecting");
    ui.statusMeta.textContent = t("status.opening");
  } else if (connected && serial) {
    const port = state.status?.port || currentPortName() || t("label.port");
    ui.statusText.textContent = t("status.connected", { port });
    const status = state.status;
    ui.statusMeta.textContent = status ? `${status.baudRate} · ${frameLabel(status.dataBits, status.parity, status.stopBits)}` : t("status.metaConnected");
  } else if (connected) {
    const status = state.netStatus;
    if (status?.role === "server" || state.protocol === "udp") {
      ui.statusText.textContent = t("status.listening", { addr: status?.localAddr || ui.netAddress.value.trim() });
    } else {
      ui.statusText.textContent = t("status.connected", { port: status?.remoteAddr || status?.localAddr || ui.netAddress.value.trim() });
    }
    const peers = status?.peers ?? 0;
    const peerLabel = peers > 1 ? t("net.peers", { count: peers }) : peers === 1 ? t("net.peersOne", { count: 1 }) : "";
    ui.statusMeta.textContent = [protocolLabel(state.protocol), state.protocol === "udp" ? "" : netRoleLabel(state.netRole), peerLabel].filter(Boolean).join(" · ");
  } else {
    ui.statusText.textContent = t("status.disconnected");
    ui.statusMeta.textContent = serial ? t("status.metaIdle") : t("status.metaNetIdle");
  }
  if (state.reconnecting) {
    ui.connectBtn.textContent = t("action.cancelReconnect");
    ui.connectBtn.classList.remove("is-connected");
    ui.connectBtn.disabled = false;
    ui.connectHint.textContent = t("hint.reconnecting");
  } else {
    ui.connectBtn.textContent = connected ? t("action.disconnect") : state.connecting ? t("action.connecting") : t("action.connect");
    ui.connectBtn.classList.toggle("is-connected", connected);
    ui.connectBtn.disabled = state.connecting;
    ui.connectHint.textContent = connected ? (serial ? t("hint.connected") : t("hint.connectedNet")) : serial ? t("hint.connect") : t("hint.connectNet");
  }
  ui.connectBtn.classList.toggle("is-reconnecting", state.reconnecting);
  ui.autoReconnectToggle.checked = state.autoReconnect;
  ui.connectionSubtitle.textContent = serial ? t("panel.connectionSubtitle") : t("panel.netSubtitle");
  ui.manualToggle.textContent = state.manual ? t("action.manualList") : t("action.manualInput");
  ui.portSelect.disabled = busy || state.ports.length === 0;
  ui.manualPort.disabled = busy;
  ui.manualToggle.disabled = busy;
  ui.refreshBtn.disabled = busy || portsLoading;
  ui.refreshBtn.hidden = !serial;
  ui.baudRate.disabled = busy;
  ui.dataBits.disabled = busy;
  ui.parity.disabled = busy;
  ui.stopBits.disabled = busy;
  ui.netMode.disabled = busy || state.protocol === "udp";
  ui.netAddress.disabled = busy;
  ui.netLocalPort.disabled = busy || state.protocol !== "udp";
  ui.protocolSwitch.classList.toggle("is-disabled", busy);
  for (const button of Array.from(ui.protocolSwitch.querySelectorAll<HTMLButtonElement>("button[data-protocol]"))) {
    button.disabled = busy;
  }
  ui.repeatToggle.disabled = !connected;
  ui.repeatInterval.disabled = !connected;
  ui.pauseBtn.disabled = !connected;
  syncLiveBadge();
  syncPauseOverlay();
  updatePauseButton();
  refreshSendState();
}

function syncConfigFromStatus(status: SerialStatus): void {
  ui.baudRate.value = String(status.baudRate);
  setSelectValue(ui.dataBits, String(status.dataBits));
  setSelectValue(ui.parity, status.parity);
  setSelectValue(ui.stopBits, String(status.stopBits));
  state.dtr = status.dtr;
  state.rts = status.rts;
}

function setSelectValue(select: HTMLSelectElement, value: string): void {
  const option = Array.from(select.options).find((item) => item.value === value);
  if (option) {
    select.value = value;
  }
}

function syncSignalUI(status?: SerialStatus): void {
  const source = status ?? state.status;
  if (source) {
    state.dtr = source.dtr;
    state.rts = source.rts;
  }
  updateSignalToggle("dtr", state.dtr);
  updateSignalToggle("rts", state.rts);
  const connected = state.connected;
  ui.ctsChip.classList.toggle("is-on", connected && !!source?.cts);
  ui.dsrChip.classList.toggle("is-on", connected && !!source?.dsr);
  ui.dcdChip.classList.toggle("is-on", connected && !!source?.dcd);
  ui.riChip.classList.toggle("is-on", connected && !!source?.ri);
}

function updateSignalToggle(signal: "dtr" | "rts", enabled: boolean): void {
  const button = signal === "dtr" ? ui.dtrToggle : ui.rtsToggle;
  button.classList.toggle("is-on", enabled);
  button.setAttribute("aria-pressed", String(enabled));
}

async function toggleLine(signal: "dtr" | "rts"): Promise<void> {
  if (state.connecting) {
    return;
  }
  const button = signal === "dtr" ? ui.dtrToggle : ui.rtsToggle;
  if (button.disabled) {
    return;
  }
  const next = !button.classList.contains("is-on");
  button.disabled = true;
  try {
    await SerialService.SetLine(signal.toUpperCase(), next);
    if (signal === "dtr") {
      state.dtr = next;
    } else {
      state.rts = next;
    }
    if (state.status) {
      if (signal === "dtr") {
        state.status.dtr = next;
      } else {
        state.status.rts = next;
      }
    }
    updateSignalToggle(signal, next);
    scheduleSaveSettings();
  } catch (error) {
    showError(errorMessage(error));
  } finally {
    button.disabled = false;
  }
}

function syncLiveBadge(): void {
  const live = state.connected && !state.paused;
  const paused = state.connected && state.paused;
  ui.liveBadge.classList.toggle("is-live", live);
  ui.liveBadge.classList.toggle("is-paused", paused);
  ui.liveText.textContent = state.connected ? (state.paused ? t("live.paused") : t("live.live")) : t("live.waiting");
}

function syncPauseOverlay(): void {
  ui.pausedOverlay.hidden = !(state.connected && state.paused);
  ui.pausedBytes.textContent = formatBytes(pendingBytes);
}

function updatePauseButton(): void {
  ui.pauseBtn.setAttribute("aria-pressed", String(state.paused));
  const label = state.paused ? t("action.resume") : t("action.pause");
  ui.pauseBtn.title = label;
  ui.pauseBtn.setAttribute("aria-label", label);
  const pauseIcon = ui.pauseBtn.querySelector<SVGElement>(".icon-pause");
  const playIcon = ui.pauseBtn.querySelector<SVGElement>(".icon-play");
  pauseIcon?.toggleAttribute("hidden", state.paused);
  playIcon?.toggleAttribute("hidden", !state.paused);
}

function togglePause(): void {
  if (!state.connected) {
    return;
  }
  state.paused = !state.paused;
  if (!state.paused) {
    flushPending();
  }
  syncLiveBadge();
  syncPauseOverlay();
  updatePauseButton();
  updateConnectionUI();
}

function startPolling(): void {
  if (pollTimer !== null) {
    return;
  }
  pollTimer = window.setInterval(() => {
    void pollStatus();
  }, STATUS_POLL_MS);
  void pollStatus();
}

function stopPolling(): void {
  if (pollTimer !== null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
}

async function pollStatus(): Promise<void> {
  if (pollInFlight || !state.connected) {
    return;
  }
  pollInFlight = true;
  try {
    const status = state.protocol === "serial" ? await SerialService.GetStatus() : await NetworkService.GetStatus();
    if (state.connected) {
      if (state.protocol === "serial") {
        applyStatus(status as SerialStatus);
      } else {
        applyNetworkStatus(status as NetworkStatus);
      }
    }
  } catch {
    // Ignore transient status errors; the state event carries fatal errors.
  } finally {
    pollInFlight = false;
  }
}

function updateRate(): void {
  const now = Date.now();
  if (state.connected && state.connectedAtMs > 0) {
    const elapsed = (now - state.rateLastAt) / 1000;
    if (elapsed >= 0.2) {
      const delta = Math.max(0, state.rxTotal - state.rateLastRx);
      const instant = delta / elapsed;
      state.rxRate = state.rxRate <= 0 ? instant : state.rxRate * 0.4 + instant * 0.6;
      state.rateLastRx = state.rxTotal;
      state.rateLastAt = now;
    }
  } else {
    state.rxRate = 0;
  }
}

function updateStatsDom(): void {
  ui.rxBytes.textContent = formatBytes(state.rxTotal);
  ui.txBytes.textContent = formatBytes(state.txTotal);
  ui.rxRate.textContent = state.connected ? formatRate(state.rxRate) : "0 B/s";
  ui.sessionTime.textContent = formatSession(state.connected && state.connectedAtMs > 0 ? Date.now() - state.connectedAtMs : 0);
}

function startSessionTimer(): void {
  if (sessionTimer !== null) {
    return;
  }
  sessionTimer = window.setInterval(() => {
    updateRate();
    updateStatsDom();
    updateReconnectCountdown();
  }, 1000);
}

function discardPending(): void {
  pendingChunks = [];
  pendingBytes = 0;
  syncPauseOverlay();
}

function queuePaused(bytes: Uint8Array, time: number, peer = ""): void {
  pendingChunks.push({ dir: "rx", bytes, time, peer });
  pendingBytes += bytes.length;
  while (pendingBytes > MAX_PENDING_BYTES && pendingChunks.length > 1) {
    const dropped = pendingChunks.shift();
    if (!dropped) {
      break;
    }
    pendingBytes -= dropped.bytes.length;
  }
  syncPauseOverlay();
}

function flushPending(): void {
  if (pendingChunks.length === 0) {
    pendingBytes = 0;
    syncPauseOverlay();
    return;
  }
  const batch = pendingChunks;
  pendingChunks = [];
  pendingBytes = 0;
  for (const chunk of batch) {
    appendLogEntry(chunk.dir, chunk.bytes, chunk.time, chunk.peer);
  }
  updateLineCount();
  updateEmptyState();
  followOutput();
  syncPauseOverlay();
}

function queueIncoming(dir: Direction, bytes: Uint8Array, time: number, peer = ""): void {
  if (bytes.length === 0) {
    return;
  }
  incoming.push({ dir, bytes, time, peer });
  if (flushScheduled) {
    return;
  }
  flushScheduled = true;
  window.requestAnimationFrame(() => {
    flushScheduled = false;
    flushIncoming();
  });
}

function flushIncoming(): void {
  if (incoming.length === 0) {
    return;
  }
  const batch = incoming;
  incoming = [];
  let appended = false;
  for (const chunk of batch) {
    if (chunk.dir === "rx" && state.paused) {
      queuePaused(chunk.bytes, chunk.time);
      continue;
    }
    appendLogEntry(chunk.dir, chunk.bytes, chunk.time, chunk.peer);
    appended = true;
  }
  if (appended) {
    updateLineCount();
    updateEmptyState();
    followOutput();
  }
  updateStatsDom();
  syncPauseOverlay();
}

function appendLogEntry(dir: Direction, bytes: Uint8Array, time: number, peer = ""): void {
  if (bytes.length === 0) {
    return;
  }
  const last = entries[entries.length - 1];
  const canMerge = state.view === "text" && !!last && last.dir === dir && last.peer === peer && Math.abs(time - last.updatedAt) <= TEXT_MERGE_GAP_MS;
  if (last && canMerge) {
    last.chunks.push(bytes);
    last.length += bytes.length;
    last.updatedAt = time;
    let decoded = "";
    try {
      decoded = last.decoder.decode(bytes, { stream: true });
    } catch {
      decoded = "";
    }
    if (decoded) {
      last.text += decoded;
      last.chars += decoded.length;
      last.newlines += countNewlines(decoded);
      if (last.textNode) {
        last.textNode.appendData(decoded);
      }
    }
    totalLogBytes += bytes.length;
    trimLog();
    return;
  }

  const decoder = new TextDecoder("utf-8", { fatal: false });
  let text = "";
  try {
    text = decoder.decode(bytes, { stream: true });
  } catch {
    text = "";
  }
  const entry: LogEntry = {
    dir,
    time,
    peer,
    chunks: [bytes],
    length: bytes.length,
    offset: nextOffset,
    text,
    chars: text.length,
    newlines: countNewlines(text),
    decoder,
    updatedAt: time,
    node: null,
    textNode: null,
  };
  nextOffset += bytes.length;
  totalLogBytes += bytes.length;
  entries.push(entry);
  const node = state.view === "hex" ? createHexEntry(entry) : createTextEntry(entry);
  entry.node = node;
  ui.log.append(node);
  trimLog();
}

function trimLog(): void {
  while (entries.length > MAX_LOG_ENTRIES || (entries.length > 1 && totalLogBytes > MAX_LOG_BYTES)) {
    const removed = entries.shift();
    if (!removed) {
      break;
    }
    totalLogBytes -= removed.length;
    if (totalLogBytes < 0) {
      totalLogBytes = 0;
    }
    removed.node?.remove();
  }
}

function spanNode(className: string, text: string): HTMLSpanElement {
  const node = document.createElement("span");
  node.className = className;
  node.textContent = text;
  return node;
}

function createTextEntry(entry: LogEntry): HTMLElement {
  const wrap = document.createElement("span");
  wrap.className = "event";
  if (state.timestamps) {
    wrap.append(spanNode("event-meta", formatTimestamp(entry.time)));
  }
  const tag = spanNode(`event-tag ${entry.dir}`, entry.dir.toUpperCase());
  if (entry.peer) {
    wrap.append(tag, spanNode("event-peer", entry.peer));
  } else {
    wrap.append(tag);
  }
  const body = document.createElement("span");
  body.className = `seg ${entry.dir}`;
  const textNode = document.createTextNode(entry.text);
  body.append(textNode);
  entry.textNode = textNode;
  wrap.append(body);
  return wrap;
}

function createHexEntry(entry: LogEntry): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "hex-entry";
  entry.textNode = null;
  const bytes = concatChunks(entry.chunks);
  for (let row = 0; row < bytes.length; row += 16) {
    const part = bytes.subarray(row, row + 16);
    const line = document.createElement("div");
    line.className = "hex-line";
    line.append(
      spanNode("hex-meta", state.timestamps ? formatTimestamp(entry.time) : ""),
      spanNode(`hex-tag ${entry.dir}`, entry.dir.toUpperCase()),
      spanNode("hex-offset", formatOffset(entry.offset + row)),
      spanNode("hex-bytes", hexOf(part)),
      spanNode("hex-ascii", asciiOf(part)),
    );
    wrap.append(line);
  }
  return wrap;
}

function concatChunks(chunks: Uint8Array[]): Uint8Array {
  if (chunks.length === 0) {
    return new Uint8Array(0);
  }
  if (chunks.length === 1) {
    return chunks[0];
  }
  let total = 0;
  for (const chunk of chunks) {
    total += chunk.length;
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

function renderLog(): void {
  const previousTop = ui.consoleScroll.scrollTop;
  const fragment = document.createDocumentFragment();
  for (const entry of entries) {
    const node = state.view === "hex" ? createHexEntry(entry) : createTextEntry(entry);
    entry.node = node;
    fragment.append(node);
  }
  ui.log.replaceChildren(fragment);
  updateLineCount();
  updateEmptyState();
  if (state.autoScroll) {
    ui.consoleScroll.scrollTop = ui.consoleScroll.scrollHeight;
  } else {
    ui.consoleScroll.scrollTop = previousTop;
  }
}

function syncViewUI(): void {
  for (const button of Array.from(ui.viewToggle.querySelectorAll<HTMLButtonElement>("button"))) {
    const active = button.dataset.view === state.view;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  ui.log.classList.toggle("hex-mode", state.view === "hex");
  ui.log.classList.toggle("text-mode", state.view === "text");
}

function setView(view: LogView): void {
  if (state.view === view) {
    return;
  }
  state.view = view;
  syncViewUI();
  renderLog();
  scheduleSaveSettings();
}

function toggleTimestamp(): void {
  state.timestamps = !state.timestamps;
  updateTimestampButton();
  renderLog();
  scheduleSaveSettings();
}

function updateTimestampButton(): void {
  const label = state.timestamps ? t("title.showTimestamps") : t("title.hideTimestamps");
  ui.timestampBtn.classList.toggle("is-on", state.timestamps);
  ui.timestampBtn.setAttribute("aria-pressed", String(state.timestamps));
  ui.timestampBtn.title = label;
  ui.timestampBtn.setAttribute("aria-label", label);
}

function toggleAutoScroll(): void {
  state.autoScroll = !state.autoScroll;
  updateAutoScrollButton();
  if (state.autoScroll) {
    followOutput();
  }
  scheduleSaveSettings();
}

function updateAutoScrollButton(): void {
  ui.autoScrollBtn.classList.toggle("is-on", state.autoScroll);
  ui.autoScrollBtn.setAttribute("aria-pressed", String(state.autoScroll));
}

function updateLineCount(): void {
  let count = 0;
  if (state.view === "hex") {
    for (const entry of entries) {
      count += Math.ceil(entry.length / 16);
    }
  } else {
    for (const entry of entries) {
      if (entry.chars === 0) {
        continue;
      }
      count += 1 + entry.newlines;
      if (entry.text.endsWith("\n")) {
        count -= 1;
      }
    }
  }
  ui.lineCount.textContent = countLabel(count);
}

function updateEmptyState(): void {
  const hasData = entries.length > 0;
  ui.emptyState.hidden = hasData;
  ui.exportBtn.disabled = !hasData;
}

function followOutput(): void {
  if (!state.autoScroll || state.paused) {
    return;
  }
  window.requestAnimationFrame(() => {
    if (!state.autoScroll || state.paused) {
      return;
    }
    ui.consoleScroll.scrollTop = ui.consoleScroll.scrollHeight;
  });
}

function lineEndingText(): string {
  switch (ui.lineEnding.value) {
    case "cr":
      return "\r";
    case "lf":
      return "\n";
    case "crlf":
      return "\r\n";
    default:
      return "";
  }
}

function buildPayload(): PayloadResult {
  const raw = ui.sendInput.value;
  if (state.sendMode === "hex") {
    const compact = raw.replace(/0x/gi, " ").replace(/[\s,;]+/g, "");
    if (compact.length === 0) {
      return { bytes: new Uint8Array(0), error: null };
    }
    if (!/^[0-9a-fA-F]+$/.test(compact)) {
      return { bytes: null, error: t("error.hexChars") };
    }
    if (compact.length % 2 !== 0) {
      return { bytes: null, error: t("error.hexEven") };
    }
    const bytes = new Uint8Array(compact.length / 2);
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Number.parseInt(compact.slice(index * 2, index * 2 + 2), 16);
    }
    return { bytes, error: null };
  }
  if (raw.length === 0) {
    return { bytes: new Uint8Array(0), error: null };
  }
  return { bytes: textEncoder.encode(raw + lineEndingText()), error: null };
}

function syncSendModeUI(): void {
  for (const button of Array.from(ui.sendModeToggle.querySelectorAll<HTMLButtonElement>("button"))) {
    const active = button.dataset.mode === state.sendMode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  ui.sendInput.placeholder = state.sendMode === "hex" ? t("placeholder.sendHex") : t("placeholder.sendText");
  ui.sendEncoding.textContent = state.sendMode === "hex" ? "HEX" : "UTF-8";
  refreshSendState();
}

function setSendMode(mode: SendMode): void {
  if (state.sendMode === mode) {
    return;
  }
  state.sendMode = mode;
  syncSendModeUI();
  scheduleSaveSettings();
}

function refreshSendState(): void {
  const payload = buildPayload();
  const bytes = payload.bytes;
  const valid = payload.error === null && bytes !== null;
  const count = bytes ? bytes.length : 0;
  ui.sendByteCount.title = payload.error ?? "";
  if (payload.error) {
    ui.sendByteCount.textContent = t("send.formatError");
    ui.sendByteCount.classList.add("is-error");
  } else {
    ui.sendByteCount.textContent = byteLabel(count);
    ui.sendByteCount.classList.remove("is-error");
  }
  ui.lineEnding.disabled = !state.connected || state.sendMode === "hex";
  const canSend = state.connected && valid && count > 0;
  if (state.sending) {
    ui.sendBtn.disabled = true;
  } else if (state.repeatRunning) {
    ui.sendBtn.disabled = false;
  } else {
    ui.sendBtn.disabled = !canSend;
  }
  updateSendButtonLabel();
}

function updateSendButtonLabel(): void {
  if (state.repeatRunning) {
    ui.sendBtnText.textContent = t("action.stop");
    ui.sendBtn.classList.add("is-stop");
    return;
  }
  ui.sendBtn.classList.remove("is-stop");
  ui.sendBtnText.textContent = state.sending ? t("send.sending") : t("action.send");
}

function repeatIntervalMs(): number {
  const parsed = Number.parseInt(ui.repeatInterval.value, 10);
  if (!Number.isFinite(parsed)) {
    return 1000;
  }
  return Math.min(60000, Math.max(50, parsed));
}

function startRepeat(): void {
  if (!state.connected) {
    ui.repeatToggle.checked = false;
    toast(t("toast.connectFirst"), "info");
    return;
  }
  const payload = buildPayload();
  if (payload.error) {
    ui.repeatToggle.checked = false;
    showError(t("error.sendInvalid", { error: payload.error }));
    toast(t("toast.sendInvalid"), "error");
    return;
  }
  if (!payload.bytes || payload.bytes.length === 0) {
    ui.repeatToggle.checked = false;
    toast(t("toast.repeatEmpty"), "info");
    return;
  }
  ui.repeatInterval.value = String(repeatIntervalMs());
  state.repeatRunning = true;
  refreshSendState();
  void repeatTick();
}

function stopRepeat(): void {
  if (repeatTimer !== null) {
    window.clearTimeout(repeatTimer);
    repeatTimer = null;
  }
  state.repeatRunning = false;
  ui.repeatToggle.checked = false;
  refreshSendState();
}

function scheduleRepeat(): void {
  if (repeatTimer !== null) {
    window.clearTimeout(repeatTimer);
    repeatTimer = null;
  }
  if (!state.repeatRunning) {
    return;
  }
  repeatTimer = window.setTimeout(() => {
    repeatTimer = null;
    void repeatTick();
  }, repeatIntervalMs());
}

async function repeatTick(): Promise<void> {
  if (!state.repeatRunning) {
    return;
  }
  if (!state.connected) {
    stopRepeat();
    return;
  }
  if (state.sending) {
    scheduleRepeat();
    return;
  }
  const payload = buildPayload();
  if (payload.error || !payload.bytes || payload.bytes.length === 0) {
    stopRepeat();
    toast(t("toast.repeatStopped"), "error");
    return;
  }
  const ok = await writePayload(payload.bytes);
  if (!ok) {
    stopRepeat();
    return;
  }
  if (state.repeatRunning) {
    scheduleRepeat();
  }
}

async function sendOnce(): Promise<void> {
  if (!state.connected || state.sending || state.repeatRunning) {
    return;
  }
  const payload = buildPayload();
  if (payload.error) {
    showError(t("error.sendInvalid", { error: payload.error }));
    toast(t("toast.sendInvalid"), "error");
    return;
  }
  if (!payload.bytes || payload.bytes.length === 0) {
    return;
  }
  const ok = await writePayload(payload.bytes);
  if (ok) {
    recordSendHistory(ui.sendInput.value);
  }
}

async function writePayload(bytes: Uint8Array): Promise<boolean> {
  if (!state.connected || state.sending) {
    return false;
  }
  state.sending = true;
  refreshSendState();
  try {
    const payload = bytesToBase64(bytes);
    const written = state.protocol === "serial" ? await SerialService.SendBase64(payload) : await NetworkService.SendBase64(payload, state.sendMode === "hex");
    if (!Number.isFinite(written) || written <= 0) {
      throw new Error(t("error.noBytes"));
    }
    const sent = written >= bytes.length ? bytes : bytes.subarray(0, written);
    state.txTotal += sent.length;
    queueIncoming("tx", sent, Date.now());
    updateStatsDom();
    clearError();
    return true;
  } catch (error) {
    const message = t("error.sendFailed", { error: errorMessage(error) });
    showError(message);
    toast(t("toast.sendFailed"), "error");
    return false;
  } finally {
    state.sending = false;
    refreshSendState();
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
    for (let index = 0; index < chunk.length; index += 1) {
      binary += String.fromCharCode(chunk[index]);
    }
  }
  return window.btoa(binary);
}

function base64ToBytes(payload: string): Uint8Array {
  if (!payload) {
    return new Uint8Array(0);
  }
  try {
    const binary = window.atob(payload);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    return new Uint8Array(0);
  }
}

function clearLog(): void {
  entries = [];
  incoming = [];
  pendingChunks = [];
  pendingBytes = 0;
  totalLogBytes = 0;
  nextOffset = 0;
  ui.log.replaceChildren();
  updateLineCount();
  updateEmptyState();
  syncPauseOverlay();
  toast(t("toast.cleared"), "success");
}

async function exportLog(): Promise<void> {
  if (entries.length === 0) {
    toast(t("toast.noExport"), "info");
    return;
  }
  try {
    const path = await SerialService.SaveLog(`serial-log-${timestampForFile()}.txt`, buildExportContent());
    if (path) {
      toast(t("toast.saved"), "success");
    }
  } catch (error) {
    showError(t("error.saveFailed", { error: errorMessage(error) }));
    toast(t("toast.saveFailed"), "error");
  }
}

function buildExportContent(): string {
  const lines: string[] = [];
  const locale = getLanguage() === "zh" ? "zh-CN" : "en-US";
  lines.push(t("log.title"));
  lines.push(t("log.exportedAt", { date: new Date().toLocaleString(locale, { hour12: false }) }));
  const status = state.status;
  if (status) {
    lines.push(t("log.port", { port: status.port, frame: `${status.baudRate} ${frameLabel(status.dataBits, status.parity, status.stopBits)}` }));
  }
  lines.push(`${t("log.received", { value: formatBytes(state.rxTotal) })}  ${t("log.sent", { value: formatBytes(state.txTotal) })}`);
  lines.push(t("log.format", { value: state.view === "hex" ? "HEX" : t("label.text") }));
  lines.push("");
  for (const entry of entries) {
    const stamp = formatTimestamp(entry.time);
    const tag = entry.dir.toUpperCase();
    const peer = entry.peer ? ` ${entry.peer}` : "";
    if (state.view === "hex") {
      const bytes = concatChunks(entry.chunks);
      for (let row = 0; row < bytes.length; row += 16) {
        const part = bytes.subarray(row, row + 16);
        lines.push(`${stamp} ${tag}${peer} ${formatOffset(entry.offset + row)}  ${hexOf(part)}  ${asciiOf(part)}`);
      }
    } else {
      const normalized = entry.text.split("\r\n").join("\n").split("\r").join("\n");
      lines.push(`${stamp} ${tag}${peer} ${normalized}`);
    }
  }
  return `${lines.join("\r\n")}\r\n`;
}

function timestampForFile(): string {
  const date = new Date();
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function formatTimestamp(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${String(date.getMilliseconds()).padStart(3, "0")}`;
}

function formatOffset(offset: number): string {
  return `0x${offset.toString(16).toUpperCase().padStart(8, "0")}`;
}

function hexOf(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let index = 0; index < bytes.length; index += 1) {
    parts.push(bytes[index].toString(16).toUpperCase().padStart(2, "0"));
  }
  return parts.join(" ").padEnd(47, " ");
}

function asciiOf(bytes: Uint8Array): string {
  let output = "";
  for (let index = 0; index < bytes.length; index += 1) {
    const byte = bytes[index];
    output += byte >= 32 && byte <= 126 ? String.fromCharCode(byte) : ".";
  }
  return output;
}

function frameLabel(dataBits: number, parity: string, stopBits: string | number): string {
  return `${dataBits}${parityLetter(parity)}${stopBits}`;
}

function parityLetter(parity: string): string {
  switch (parity.toLowerCase()) {
    case "odd":
      return "O";
    case "even":
      return "E";
    case "mark":
      return "M";
    case "space":
      return "S";
    default:
      return "N";
  }
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 || value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
}

function formatRate(bytesPerSecond: number): string {
  return `${formatBytes(bytesPerSecond)}/s`;
}

function formatSession(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value: number): string => String(value).padStart(2, "0");
  return hours > 0 ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

function countNewlines(text: string): number {
  let count = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) === 10) {
      count += 1;
    }
  }
  return count;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === "string") {
    return error;
  }
  if (error && typeof error === "object") {
    const record = error as { message?: unknown };
    if (typeof record.message === "string") {
      return record.message;
    }
  }
  return t("error.unknown");
}

function showError(message: string): void {
  if (!message) {
    return;
  }
  ui.errorText.textContent = message;
  ui.errorBanner.hidden = false;
}

function clearError(): void {
  ui.errorText.textContent = "";
  ui.errorBanner.hidden = true;
}

function toast(message: string, kind: ToastKind = "info"): void {
  ui.toastMessage.textContent = message;
  ui.toast.classList.remove("is-error", "is-success");
  if (kind === "error") {
    ui.toast.classList.add("is-error");
  } else if (kind === "success") {
    ui.toast.classList.add("is-success");
  }
  ui.toast.classList.add("is-visible");
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
  }
  toastTimer = window.setTimeout(() => {
    ui.toast.classList.remove("is-visible");
    toastTimer = null;
  }, TOAST_MS);
}

function bindBackendEvents(): void {
  Events.On(SerialData, (event) => {
    const payload = event.data as SerialDataEvent;
    if (!payload || !payload.data) {
      return;
    }
    const bytes = base64ToBytes(payload.data);
    if (bytes.length === 0) {
      return;
    }
    state.rxTotal += bytes.length;
    queueIncoming("rx", bytes, payload.timestamp || Date.now());
  });
  Events.On(SerialState, (event) => {
    const payload = event.data as SerialStateEvent;
    if (!payload || !payload.status || state.protocol !== "serial") {
      return;
    }
    applyStatus(payload.status, payload.error || undefined);
  });
  Events.On(NetData, (event) => {
    const payload = event.data as NetworkDataEvent;
    if (!payload || !payload.data || state.protocol === "serial") {
      return;
    }
    const bytes = base64ToBytes(payload.data);
    if (bytes.length === 0) {
      return;
    }
    state.rxTotal += bytes.length;
    queueIncoming("rx", bytes, payload.timestamp || Date.now(), payload.peer || "");
  });
  Events.On(NetState, (event) => {
    const payload = event.data as NetworkStateEvent;
    if (!payload || !payload.status || state.protocol === "serial") {
      return;
    }
    applyNetworkStatus(payload.status, payload.error || undefined);
  });
}

init();
bindBackendEvents();


