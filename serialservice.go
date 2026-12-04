package main

import (
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"go.bug.st/serial"
	"go.bug.st/serial/enumerator"
)

const (
	serialDataEvent  = "serial:data"
	serialStateEvent = "serial:state"
)

func init() {
	application.RegisterEvent[SerialDataEvent](serialDataEvent)
	application.RegisterEvent[SerialStateEvent](serialStateEvent)
}

// PortInfo describes one serial port available on this machine.
type PortInfo struct {
	Name         string `json:"name"`
	Description  string `json:"description"`
	IsUSB        bool   `json:"isUsb"`
	VID          string `json:"vid"`
	PID          string `json:"pid"`
	SerialNumber string `json:"serialNumber"`
	Manufacturer string `json:"manufacturer"`
}

// SerialConfig is the serial line configuration supplied by the UI.
type SerialConfig struct {
	Port     string `json:"port"`
	BaudRate int    `json:"baudRate"`
	DataBits int    `json:"dataBits"`
	Parity   string `json:"parity"`
	StopBits string `json:"stopBits"`
}

// SerialStatus is a snapshot of the connection and its counters.
type SerialStatus struct {
	Connected   bool   `json:"connected"`
	Port        string `json:"port"`
	BaudRate    int    `json:"baudRate"`
	DataBits    int    `json:"dataBits"`
	Parity      string `json:"parity"`
	StopBits    string `json:"stopBits"`
	RxBytes     int64  `json:"rxBytes"`
	TxBytes     int64  `json:"txBytes"`
	ConnectedAt int64  `json:"connectedAt"`
	DTR         bool   `json:"dtr"`
	RTS         bool   `json:"rts"`
	CTS         bool   `json:"cts"`
	DSR         bool   `json:"dsr"`
	DCD         bool   `json:"dcd"`
	RI          bool   `json:"ri"`
}

// SerialDataEvent carries a base64 encoded chunk received from the port.
type SerialDataEvent struct {
	Data      string `json:"data"`
	Timestamp int64  `json:"timestamp"`
}

// SerialStateEvent tells the UI that the connection state changed.
type SerialStateEvent struct {
	Status SerialStatus `json:"status"`
	Error  string       `json:"error,omitempty"`
}

// SerialService owns the open port, the read loop and the session counters.
type SerialService struct {
	mu          sync.Mutex
	port        serial.Port
	cfg         SerialConfig
	connected   bool
	connectedAt time.Time
	dtr         bool
	rts         bool
	rxBytes     int64
	txBytes     int64
	generation  uint64
	app         *application.App
}

func NewSerialService() *SerialService {
	return &SerialService{dtr: true, rts: true}
}

func (s *SerialService) attach(app *application.App) {
	s.app = app
}

// ListPorts enumerates the serial ports, including USB metadata when available.
func (s *SerialService) ListPorts() ([]PortInfo, error) {
	// Ports visible to the Setup API carry USB metadata; SERIALCOMM also sees
	// drivers the Setup API misses (CH340 clones, virtual ports). Merge both.
	details, detailsErr := enumerator.GetDetailedPortsList()
	names, namesErr := serial.GetPortsList()
	registryNames := platformSerialPortNames()
	if detailsErr != nil && namesErr != nil && len(registryNames) == 0 {
		return []PortInfo{}, errors.New("枚举串口失败：" + friendlySerialError(detailsErr))
	}

	ports := make([]PortInfo, 0, len(details)+len(names)+len(registryNames))
	seen := make(map[string]bool, len(details)+len(names))
	for _, d := range details {
		if d == nil || strings.TrimSpace(d.Name) == "" {
			continue
		}
		key := strings.ToUpper(strings.TrimSpace(d.Name))
		if seen[key] {
			continue
		}
		seen[key] = true
		description := strings.TrimSpace(d.Product)
		if description == "" {
			if d.IsUSB {
				description = "USB 串口设备"
			} else {
				description = "串口设备"
			}
		}
		ports = append(ports, PortInfo{
			Name:         d.Name,
			Description:  description,
			IsUSB:        d.IsUSB,
			VID:          strings.ToUpper(d.VID),
			PID:          strings.ToUpper(d.PID),
			SerialNumber: d.SerialNumber,
			Manufacturer: d.Manufacturer,
		})
	}
	for _, name := range names {
		name = strings.TrimSpace(name)
		if name == "" {
			continue
		}
		key := strings.ToUpper(name)
		if seen[key] {
			continue
		}
		seen[key] = true
		ports = append(ports, PortInfo{Name: name, Description: "串口设备"})
	}
	for _, name := range registryNames {
		name = strings.TrimSpace(name)
		if name == "" {
			continue
		}
		key := strings.ToUpper(name)
		if seen[key] {
			continue
		}
		seen[key] = true
		ports = append(ports, PortInfo{Name: name, Description: "串口设备"})
	}
	sortPorts(ports)
	return ports, nil
}

func sortPorts(ports []PortInfo) {
	sort.SliceStable(ports, func(i, j int) bool {
		ni, nj := trailingPortNumber(ports[i].Name), trailingPortNumber(ports[j].Name)
		if ni != nj {
			return ni < nj
		}
		return strings.ToLower(ports[i].Name) < strings.ToLower(ports[j].Name)
	})
}

func trailingPortNumber(name string) int {
	i := len(name)
	for i > 0 && name[i-1] >= '0' && name[i-1] <= '9' {
		i--
	}
	if i == len(name) {
		return 1 << 30
	}
	n, err := strconv.Atoi(name[i:])
	if err != nil {
		return 1 << 30
	}
	return n
}

// OpenPort opens the requested port and starts the background reader.
func (s *SerialService) OpenPort(cfg SerialConfig) (SerialStatus, error) {
	cfg.Port = strings.TrimSpace(cfg.Port)
	if cfg.Port == "" {
		return SerialStatus{}, errors.New("请选择或输入串口")
	}
	if cfg.BaudRate < 1 || cfg.BaudRate > 12000000 {
		return SerialStatus{}, errors.New("波特率必须在 1 到 12000000 之间")
	}
	if cfg.DataBits < 5 || cfg.DataBits > 8 {
		return SerialStatus{}, errors.New("数据位必须是 5、6、7 或 8")
	}
	parity, parityName, err := parseParity(cfg.Parity)
	if err != nil {
		return SerialStatus{}, err
	}
	stopBits, stopName, err := parseStopBits(cfg.StopBits)
	if err != nil {
		return SerialStatus{}, err
	}
	cfg.Parity = parityName
	cfg.StopBits = stopName

	s.mu.Lock()
	if s.connected {
		current := s.cfg.Port
		s.mu.Unlock()
		return SerialStatus{}, fmt.Errorf("已连接 %s，请先断开当前连接", current)
	}
	mode := &serial.Mode{
		BaudRate:          cfg.BaudRate,
		DataBits:          cfg.DataBits,
		Parity:            parity,
		StopBits:          stopBits,
		InitialStatusBits: &serial.ModemOutputBits{DTR: s.dtr, RTS: s.rts},
	}
	port, openErr := serial.Open(cfg.Port, mode)
	if openErr != nil {
		s.mu.Unlock()
		return SerialStatus{}, errors.New(friendlySerialError(openErr))
	}
	if err := port.SetReadTimeout(40 * time.Millisecond); err != nil {
		_ = port.Close()
		s.mu.Unlock()
		return SerialStatus{}, errors.New("设置串口读取超时失败：" + friendlySerialError(err))
	}
	_ = port.ResetInputBuffer()
	s.port = port
	s.cfg = cfg
	s.connected = true
	s.connectedAt = time.Now()
	s.rxBytes = 0
	s.txBytes = 0
	s.generation++
	generation := s.generation
	s.mu.Unlock()

	go s.readLoop(port, generation)
	s.emitState("")
	return s.GetStatus(), nil
}

// ClosePort stops the reader and releases the port. A manual close emits no error.
func (s *SerialService) ClosePort() error {
	s.mu.Lock()
	if !s.connected {
		s.mu.Unlock()
		return nil
	}
	port := s.port
	s.port = nil
	s.connected = false
	s.connectedAt = time.Time{}
	s.generation++
	s.mu.Unlock()

	var closeErr error
	if port != nil {
		closeErr = port.Close()
	}
	s.emitState("")
	if closeErr != nil {
		return errors.New(friendlySerialError(closeErr))
	}
	return nil
}

// SendBase64 writes a base64 encoded byte payload to the open port.
func (s *SerialService) SendBase64(payload string) (int, error) {
	raw, err := base64.StdEncoding.DecodeString(payload)
	if err != nil {
		return 0, errors.New("发送数据格式无效")
	}
	if len(raw) == 0 {
		return 0, errors.New("发送内容为空")
	}

	s.mu.Lock()
	if !s.connected || s.port == nil {
		s.mu.Unlock()
		return 0, errors.New("串口尚未连接")
	}
	port := s.port
	s.mu.Unlock()

	written := 0
	for written < len(raw) {
		n, writeErr := port.Write(raw[written:])
		if n > 0 {
			written += n
			s.mu.Lock()
			s.txBytes += int64(n)
			s.mu.Unlock()
		}
		if writeErr != nil {
			return written, errors.New(friendlySerialError(writeErr))
		}
		if n == 0 {
			return written, errors.New("串口写入失败")
		}
	}
	return written, nil
}

// SetLine changes DTR or RTS, remembering the level for the next connection.
func (s *SerialService) SetLine(signal string, enabled bool) error {
	signal = strings.ToUpper(strings.TrimSpace(signal))
	if signal != "DTR" && signal != "RTS" {
		return fmt.Errorf("未知的线路信号 %q", signal)
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	old := s.dtr
	if signal == "RTS" {
		old = s.rts
		s.rts = enabled
	} else {
		s.dtr = enabled
	}
	if s.connected && s.port != nil {
		var err error
		if signal == "DTR" {
			err = s.port.SetDTR(enabled)
		} else {
			err = s.port.SetRTS(enabled)
		}
		if err != nil {
			if signal == "RTS" {
				s.rts = old
			} else {
				s.dtr = old
			}
			return errors.New(friendlySerialError(err))
		}
	}
	return nil
}

// GetStatus returns the current connection snapshot; it is also polled by the UI.
func (s *SerialService) GetStatus() SerialStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	status := SerialStatus{
		Connected: s.connected,
		Port:      s.cfg.Port,
		BaudRate:  s.cfg.BaudRate,
		DataBits:  s.cfg.DataBits,
		Parity:    s.cfg.Parity,
		StopBits:  s.cfg.StopBits,
		RxBytes:   s.rxBytes,
		TxBytes:   s.txBytes,
		DTR:       s.dtr,
		RTS:       s.rts,
	}
	if s.connected && s.port != nil {
		status.ConnectedAt = s.connectedAt.UnixMilli()
		if bits, err := s.port.GetModemStatusBits(); err == nil && bits != nil {
			status.CTS = bits.CTS
			status.DSR = bits.DSR
			status.DCD = bits.DCD
			status.RI = bits.RI
		}
	}
	return status
}

// SaveLog asks for a destination and writes the exported log as UTF-8 with a BOM.
func (s *SerialService) SaveLog(filename, content string) (string, error) {
	if s.app == nil {
		return "", errors.New("应用尚未就绪")
	}
	filename = sanitizeLogFilename(filename)
	path, err := s.app.Dialog.SaveFile().
		AddFilter("文本日志 (*.txt)", "*.txt").
		AddFilter("日志文件 (*.log)", "*.log").
		SetFilename(filename).
		SetMessage("导出串口接收日志").
		SetButtonText("保存").
		PromptForSingleSelection()
	if err != nil {
		return "", errors.New("打开保存对话框失败：" + err.Error())
	}
	if strings.TrimSpace(path) == "" {
		return "", nil
	}
	if ext := strings.ToLower(filepath.Ext(path)); ext != ".txt" && ext != ".log" {
		path += ".txt"
	}
	data := []byte(content)
	if !bytes.HasPrefix(data, []byte{0xEF, 0xBB, 0xBF}) {
		data = append([]byte{0xEF, 0xBB, 0xBF}, data...)
	}
	if err := os.WriteFile(path, data, 0o644); err != nil {
		return "", errors.New("写入日志失败：" + err.Error())
	}
	return path, nil
}

func (s *SerialService) readLoop(port serial.Port, generation uint64) {
	buf := make([]byte, 8192)
	for {
		n, err := port.Read(buf)
		if n > 0 {
			chunk := make([]byte, n)
			copy(chunk, buf[:n])
			s.mu.Lock()
			if s.generation != generation || !s.connected {
				s.mu.Unlock()
				return
			}
			s.rxBytes += int64(n)
			s.mu.Unlock()
			s.emit(serialDataEvent, SerialDataEvent{
				Data:      base64.StdEncoding.EncodeToString(chunk),
				Timestamp: time.Now().UnixMilli(),
			})
		}
		if err != nil {
			s.handleReadError(generation, err)
			return
		}
	}
}

func (s *SerialService) handleReadError(generation uint64, err error) {
	s.mu.Lock()
	if s.generation != generation || !s.connected {
		s.mu.Unlock()
		return
	}
	port := s.port
	s.port = nil
	s.connected = false
	s.connectedAt = time.Time{}
	s.generation++
	s.mu.Unlock()
	if port != nil {
		_ = port.Close()
	}
	s.emitState(friendlySerialError(err))
}

func (s *SerialService) emit(name string, data any) {
	if s.app == nil {
		return
	}
	s.app.Event.Emit(name, data)
}

func (s *SerialService) emitState(message string) {
	if s.app == nil {
		return
	}
	s.app.Event.Emit(serialStateEvent, SerialStateEvent{Status: s.GetStatus(), Error: message})
}

func parseParity(value string) (serial.Parity, string, error) {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "", "n", "none", "no":
		return serial.NoParity, "none", nil
	case "o", "odd":
		return serial.OddParity, "odd", nil
	case "e", "even":
		return serial.EvenParity, "even", nil
	case "m", "mark":
		return serial.MarkParity, "mark", nil
	case "s", "space":
		return serial.SpaceParity, "space", nil
	default:
		return serial.NoParity, "", fmt.Errorf("不支持的校验方式 %q", value)
	}
}

func parseStopBits(value string) (serial.StopBits, string, error) {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "", "1", "one":
		return serial.OneStopBit, "1", nil
	case "1.5", "1,5", "oneandahalf":
		return serial.OnePointFiveStopBits, "1.5", nil
	case "2", "two":
		return serial.TwoStopBits, "2", nil
	default:
		return serial.OneStopBit, "", fmt.Errorf("不支持的停止位 %q", value)
	}
}

func friendlySerialError(err error) string {
	if err == nil {
		return ""
	}
	var portErr *serial.PortError
	if errors.As(err, &portErr) {
		switch portErr.Code() {
		case serial.PortBusy:
			return "串口被占用，可能正被其他程序使用"
		case serial.PortNotFound:
			return "串口不存在或已拔出"
		case serial.InvalidSerialPort:
			return "所选设备不是有效的串口"
		case serial.PermissionDenied:
			return "没有访问串口的权限"
		case serial.InvalidSpeed:
			return "当前设备不支持该波特率"
		case serial.InvalidDataBits:
			return "当前设备不支持该数据位"
		case serial.InvalidParity:
			return "当前设备不支持该校验方式"
		case serial.InvalidStopBits:
			return "当前设备不支持该停止位"
		case serial.PortClosed:
			return "串口已断开"
		case serial.ErrorEnumeratingPorts:
			return "枚举串口失败"
		}
	}
	return err.Error()
}

func sanitizeLogFilename(name string) string {
	name = strings.TrimSpace(name)
	name = strings.NewReplacer("/", "_", "\\", "_").Replace(name)
	name = filepath.Base(name)
	if name == "" || name == "." {
		name = "serialkit-" + time.Now().Format("20060102-150405") + ".txt"
	}
	name = strings.Map(func(r rune) rune {
		switch r {
		case '<', '>', ':', '"', '|', '?', '*':
			return '_'
		}
		if r < 32 {
			return '_'
		}
		return r
	}, name)
	if ext := filepath.Ext(name); strings.EqualFold(ext, ".txt") || strings.EqualFold(ext, ".log") {
		base := strings.TrimSuffix(name, ext)
		runes := []rune(base)
		if len(runes) > 80 {
			base = string(runes[:80])
		}
		return base + strings.ToLower(ext)
	}
	runes := []rune(name)
	if len(runes) > 80 {
		name = string(runes[:80])
	}
	return name + ".txt"
}
