import "./style.css";
import { applyStaticTranslations, byteLabel, countLabel, getLanguage, onLanguageChange, setLanguage, t } from "./i18n";
import { Events, Window } from "@wailsio/runtime";
import { SerialService } from "../bindings/serialkit";
import type { PortInfo, SerialConfig, SerialDataEvent, SerialStateEvent, SerialStatus } from "../bindings/serialkit";
import { SerialData, SerialState } from "../bindings/events";

type LogView = "text" | "hex";
type SendMode = "text" | "hex";
type Direction = "rx" | "tx";
type ToastKind = "info" | "success" | "error";

interface IncomingChunk {
  dir: Direction;
  bytes: Uint8Array;
  time: number;
}

interface LogEntry {
  dir: Direction;
  time: number;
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

const MAX_LOG_BYTES = 4 * 1024 * 1024;
const MAX_LOG_ENTRIES = 6000;
const MAX_PENDING_BYTES = 8 * 1024 * 1024;
const TEXT_MERGE_GAP_MS = 180;
const STATUS_POLL_MS = 800;
const TOAST_MS = 3200;

const state = {
  connected: false,
  connecting: false,
  manual: false,
  ports: [] as PortInfo[],
  view: "text" as LogView,
  sendMode: "text" as SendMode,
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

function init(): void {
  applyStaticTranslations();
  updateLanguageSwitch();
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
  startSessionTimer();
  void bootstrapBackend();
}

async function syncBackendLanguage(): Promise<void> {
  try {
    await SerialService.SetLanguage(getLanguage());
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
  updateLineCount();
}

function bindEvents(): void {
  ui.refreshBtn.addEventListener("click", () => {
    void refreshPorts(true);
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
  ui.manualPort.addEventListener("input", renderPortDetail);
  ui.portSelect.addEventListener("change", renderPortDetail);
  ui.connectBtn.addEventListener("click", () => {
    void toggleConnection();
  });
  ui.connectionForm.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") {
      return;
    }
    const target = event.target as HTMLElement;
    if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLSelectElement)) {
      return;
    }
    if (state.connected || state.connecting) {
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
  ui.lineEnding.addEventListener("change", refreshSendState);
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
    if (state.repeatRunning) {
      scheduleRepeat();
    }
  });
  ui.sendInput.addEventListener("input", refreshSendState);
  ui.sendInput.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      if (state.repeatRunning) {
        stopRepeat();
      }
      void sendOnce();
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
  } else {
    const preferred = state.ports.find((port) => port.isUsb) ?? state.ports[0];
    ui.portSelect.value = preferred.name;
  }
  ui.portSelect.disabled = false;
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
}

function currentPortName(): string {
  return state.manual ? ui.manualPort.value.trim() : ui.portSelect.value.trim();
}

async function toggleConnection(): Promise<void> {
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
  if (state.connected || state.connecting) {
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

async function disconnect(): Promise<void> {
  stopRepeat();
  let failed = false;
  try {
    await SerialService.ClosePort();
  } catch (error) {
    failed = true;
    showError(errorMessage(error));
  }
  applyDisconnectedState();
  if (!failed) {
    toast(t("toast.disconnected"), "info");
  }
}

function applyStatus(status: SerialStatus, message?: string): void {
  const wasConnected = state.connected;
  const previousConnectedAt = state.connectedAtMs;
  state.status = status;

  if (status.connected) {
    const newSession = !wasConnected || previousConnectedAt !== status.connectedAt;
    state.connected = true;
    state.connecting = false;
    state.connectedAtMs = status.connectedAt || Date.now();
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
    if (message) {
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

function updateConnectionUI(): void {
  const connected = state.connected;
  const busy = connected || state.connecting;
  ui.statusPill.classList.toggle("is-connected", connected);
  if (state.connecting) {
    ui.statusText.textContent = t("status.connecting");
    ui.statusMeta.textContent = t("status.opening");
  } else if (connected) {
    const port = state.status?.port || currentPortName() || t("label.port");
    ui.statusText.textContent = t("status.connected", { port });
    const status = state.status;
    ui.statusMeta.textContent = status ? `${status.baudRate} · ${frameLabel(status.dataBits, status.parity, status.stopBits)}` : t("status.metaConnected");
  } else {
    ui.statusText.textContent = t("status.disconnected");
    ui.statusMeta.textContent = t("status.metaIdle");
  }
  ui.connectBtn.textContent = connected ? t("action.disconnect") : state.connecting ? t("action.connecting") : t("action.connect");
  ui.connectBtn.classList.toggle("is-connected", connected);
  ui.connectBtn.disabled = state.connecting;
  ui.connectHint.textContent = connected ? t("hint.connected") : t("hint.connect");
  ui.manualToggle.textContent = state.manual ? t("action.manualList") : t("action.manualInput");
  ui.portSelect.disabled = busy || state.ports.length === 0;
  ui.manualPort.disabled = busy;
  ui.manualToggle.disabled = busy;
  ui.refreshBtn.disabled = busy || portsLoading;
  ui.baudRate.disabled = busy;
  ui.dataBits.disabled = busy;
  ui.parity.disabled = busy;
  ui.stopBits.disabled = busy;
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
    const status = await SerialService.GetStatus();
    if (state.connected) {
      applyStatus(status);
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
  }, 1000);
}

function discardPending(): void {
  pendingChunks = [];
  pendingBytes = 0;
  syncPauseOverlay();
}

function queuePaused(bytes: Uint8Array, time: number): void {
  pendingChunks.push({ dir: "rx", bytes, time });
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
    appendLogEntry(chunk.dir, chunk.bytes, chunk.time);
  }
  updateLineCount();
  updateEmptyState();
  followOutput();
  syncPauseOverlay();
}

function queueIncoming(dir: Direction, bytes: Uint8Array, time: number): void {
  if (bytes.length === 0) {
    return;
  }
  incoming.push({ dir, bytes, time });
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
    appendLogEntry(chunk.dir, chunk.bytes, chunk.time);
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

function appendLogEntry(dir: Direction, bytes: Uint8Array, time: number): void {
  if (bytes.length === 0) {
    return;
  }
  const last = entries[entries.length - 1];
  const canMerge = state.view === "text" && !!last && last.dir === dir && Math.abs(time - last.updatedAt) <= TEXT_MERGE_GAP_MS;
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
  const body = document.createElement("span");
  body.className = `seg ${entry.dir}`;
  const textNode = document.createTextNode(entry.text);
  body.append(textNode);
  entry.textNode = textNode;
  wrap.append(tag, body);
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
}

function toggleTimestamp(): void {
  state.timestamps = !state.timestamps;
  updateTimestampButton();
  renderLog();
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
  await writePayload(payload.bytes);
}

async function writePayload(bytes: Uint8Array): Promise<boolean> {
  if (!state.connected || state.sending) {
    return false;
  }
  state.sending = true;
  refreshSendState();
  try {
    const written = await SerialService.SendBase64(bytesToBase64(bytes));
    if (!Number.isFinite(written) || written <= 0) {
      throw new Error(t("error.noBytes"));
    }
    const sent = written >= bytes.length ? bytes : bytes.subarray(0, written);
    state.txTotal += sent.length;
    queueIncoming("tx", sent, Date.now());
    updateStatsDom();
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
    if (state.view === "hex") {
      const bytes = concatChunks(entry.chunks);
      for (let row = 0; row < bytes.length; row += 16) {
        const part = bytes.subarray(row, row + 16);
        lines.push(`${stamp} ${tag} ${formatOffset(entry.offset + row)}  ${hexOf(part)}  ${asciiOf(part)}`);
      }
    } else {
      const normalized = entry.text.split("\r\n").join("\n").split("\r").join("\n");
      lines.push(`${stamp} ${tag} ${normalized}`);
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
    if (!payload || !payload.status) {
      return;
    }
    applyStatus(payload.status, payload.error || undefined);
  });
}

init();
bindBackendEvents();


