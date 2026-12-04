package main

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
	"github.com/wailsapp/wails/v3/pkg/application"
)

const (
	networkDataEvent  = "net:data"
	networkStateEvent = "net:state"
)

func init() {
	application.RegisterEvent[NetworkDataEvent](networkDataEvent)
	application.RegisterEvent[NetworkStateEvent](networkStateEvent)
}

// NetworkConfig describes a network debugging session.
type NetworkConfig struct {
	Protocol  string `json:"protocol"`  // tcp, udp, websocket
	Role      string `json:"role"`      // client or server (UDP uses socket)
	Address   string `json:"address"`   // host:port, or ws://host:port/path
	LocalPort int    `json:"localPort"` // UDP listen port
}

// NetworkStatus is the public state of a network transport.
type NetworkStatus struct {
	Connected   bool   `json:"connected"`
	Protocol    string `json:"protocol"`
	Role        string `json:"role"`
	LocalAddr   string `json:"localAddr"`
	RemoteAddr  string `json:"remoteAddr"`
	Peers       int    `json:"peers"`
	RxBytes     int64  `json:"rxBytes"`
	TxBytes     int64  `json:"txBytes"`
	ConnectedAt int64  `json:"connectedAt"`
}

// NetworkDataEvent carries a received chunk.
type NetworkDataEvent struct {
	Data      string `json:"data"`
	Timestamp int64  `json:"timestamp"`
	Peer      string `json:"peer"`
	Binary    bool   `json:"binary"`
}

// NetworkStateEvent carries a status change or a fatal transport error.
type NetworkStateEvent struct {
	Status NetworkStatus `json:"status"`
	Error  string        `json:"error,omitempty"`
}

// NetworkService owns TCP, UDP and WebSocket debugging sessions.
type NetworkService struct {
	app      *application.App
	language atomic.Value

	mu          sync.Mutex
	opening     bool
	connected   bool
	protocol    string
	role        string
	localAddr   string
	remoteAddr  string
	connectedAt time.Time
	rxBytes     int64
	txBytes     int64
	generation  uint64

	listener     net.Listener
	conn         net.Conn
	udp          *net.UDPConn
	remoteUDP    *net.UDPAddr
	lastUDP      *net.UDPAddr
	httpServer   *http.Server
	httpListener net.Listener
	wsClient     *websocket.Conn
	tcpConns     map[net.Conn]string
	wsConns      map[*websocket.Conn]string
}

// NewNetworkService creates an empty network service.
func NewNetworkService() *NetworkService {
	s := &NetworkService{
		tcpConns: make(map[net.Conn]string),
		wsConns:  make(map[*websocket.Conn]string),
	}
	s.language.Store("zh")
	return s
}

func (n *NetworkService) attach(app *application.App) {
	n.app = app
}

// SetLanguage controls the language used for transport errors.
func (n *NetworkService) SetLanguage(language string) {
	normalized := strings.ToLower(strings.TrimSpace(language))
	if strings.HasPrefix(normalized, "en") {
		n.language.Store("en")
		return
	}
	n.language.Store("zh")
}

func (n *NetworkService) localize(zh, en string) string {
	if value, ok := n.language.Load().(string); ok && value == "en" {
		return en
	}
	return zh
}

func (n *NetworkService) errorf(zh, en string, args ...any) error {
	return fmt.Errorf(n.localize(zh, en), args...)
}

// Open starts a network transport. It returns once the connection or listener is ready.
func (n *NetworkService) Open(cfg NetworkConfig) (NetworkStatus, error) {
	protocol := strings.ToLower(strings.TrimSpace(cfg.Protocol))
	if protocol == "ws" {
		protocol = "websocket"
	}
	if protocol != "tcp" && protocol != "udp" && protocol != "websocket" {
		return NetworkStatus{}, n.errorf("不支持的协议 %q", "Unsupported protocol %q", cfg.Protocol)
	}
	role := strings.ToLower(strings.TrimSpace(cfg.Role))
	if role != "server" {
		role = "client"
	}
	if protocol == "udp" {
		role = "socket"
	}

	n.mu.Lock()
	if n.connected || n.opening {
		n.mu.Unlock()
		return NetworkStatus{}, n.errorf("已有网络连接，请先断开", "A network connection is already active; disconnect first")
	}
	n.opening = true
	n.mu.Unlock()
	defer func() {
		n.mu.Lock()
		n.opening = false
		n.mu.Unlock()
	}()

	switch protocol {
	case "tcp":
		return n.openTCP(cfg.Address, role)
	case "udp":
		return n.openUDP(cfg.Address, cfg.LocalPort)
	default:
		return n.openWebSocket(cfg.Address, role)
	}
}

func (n *NetworkService) openTCP(address, role string) (NetworkStatus, error) {
	address = strings.TrimSpace(address)
	if _, _, err := net.SplitHostPort(address); err != nil {
		return NetworkStatus{}, n.errorf("TCP 地址格式应为 host:port", "TCP address must be host:port")
	}
	if role == "server" {
		listener, err := net.Listen("tcp", address)
		if err != nil {
			return NetworkStatus{}, n.errorf("TCP 监听失败：%s", "TCP listen failed: %s", n.friendlyNetworkError(err))
		}
		n.mu.Lock()
		n.generation++
		generation := n.generation
		n.protocol = "tcp"
		n.role = "server"
		n.listener = listener
		n.tcpConns = make(map[net.Conn]string)
		n.connected = true
		n.connectedAt = time.Now()
		n.localAddr = listener.Addr().String()
		n.remoteAddr = ""
		n.rxBytes = 0
		n.txBytes = 0
		n.mu.Unlock()
		n.emitState("")
		go n.acceptLoop(listener, generation)
		return n.GetStatus(), nil
	}

	conn, err := net.DialTimeout("tcp", address, 10*time.Second)
	if err != nil {
		return NetworkStatus{}, n.errorf("TCP 连接失败：%s", "TCP connection failed: %s", n.friendlyNetworkError(err))
	}
	_ = conn.(*net.TCPConn).SetKeepAlive(true)
	n.mu.Lock()
	n.generation++
	generation := n.generation
	n.protocol = "tcp"
	n.role = "client"
	n.conn = conn
	n.connected = true
	n.connectedAt = time.Now()
	n.localAddr = conn.LocalAddr().String()
	n.remoteAddr = conn.RemoteAddr().String()
	n.rxBytes = 0
	n.txBytes = 0
	n.mu.Unlock()
	n.emitState("")
	go n.readTCPClient(conn, generation)
	return n.GetStatus(), nil
}

func (n *NetworkService) openUDP(address string, localPort int) (NetworkStatus, error) {
	if localPort < 0 || localPort > 65535 {
		return NetworkStatus{}, n.errorf("UDP 本地端口必须在 0 到 65535 之间", "UDP local port must be between 0 and 65535")
	}
	udp, err := net.ListenUDP("udp", &net.UDPAddr{IP: net.IPv4zero, Port: localPort})
	if err != nil {
		return NetworkStatus{}, n.errorf("UDP 监听失败：%s", "UDP listen failed: %s", n.friendlyNetworkError(err))
	}
	var remote *net.UDPAddr
	if value := strings.TrimSpace(address); value != "" {
		remote, err = net.ResolveUDPAddr("udp", value)
		if err != nil {
			_ = udp.Close()
			return NetworkStatus{}, n.errorf("UDP 目标地址无效：%s", "Invalid UDP target address: %s", n.friendlyNetworkError(err))
		}
	}
	n.mu.Lock()
	n.generation++
	generation := n.generation
	n.protocol = "udp"
	n.role = "socket"
	n.udp = udp
	n.remoteUDP = remote
	n.lastUDP = nil
	n.connected = true
	n.connectedAt = time.Now()
	n.localAddr = udp.LocalAddr().String()
	n.remoteAddr = ""
	if remote != nil {
		n.remoteAddr = remote.String()
	}
	n.rxBytes = 0
	n.txBytes = 0
	n.mu.Unlock()
	n.emitState("")
	go n.readUDP(udp, generation)
	return n.GetStatus(), nil
}

func (n *NetworkService) openWebSocket(address, role string) (NetworkStatus, error) {
	u, err := parseWebSocketURL(address, role == "server")
	if err != nil {
		return NetworkStatus{}, err
	}
	if role == "server" {
		listener, err := net.Listen("tcp", u.Host)
		if err != nil {
			return NetworkStatus{}, n.errorf("WebSocket 监听失败：%s", "WebSocket listen failed: %s", n.friendlyNetworkError(err))
		}
		path := u.Path
		if path == "" {
			path = "/"
		}
		n.mu.Lock()
		n.generation++
		generation := n.generation
		n.protocol = "websocket"
		n.role = "server"
		n.wsConns = make(map[*websocket.Conn]string)
		n.connected = true
		n.connectedAt = time.Now()
		n.localAddr = listener.Addr().String()
		n.remoteAddr = ""
		n.rxBytes = 0
		n.txBytes = 0
		n.httpListener = listener
		mux := http.NewServeMux()
		mux.HandleFunc(path, func(w http.ResponseWriter, r *http.Request) {
			n.handleWebSocketUpgrade(w, r, generation)
		})
		server := &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second}
		n.httpServer = server
		n.mu.Unlock()
		n.emitState("")
		go func() {
			if serveErr := server.Serve(listener); serveErr != nil && !errors.Is(serveErr, http.ErrServerClosed) {
				n.handleNetworkError(generation, serveErr)
			}
		}()
		return n.GetStatus(), nil
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	ws, _, err := websocket.Dial(ctx, u.String(), nil)
	if err != nil {
		return NetworkStatus{}, n.errorf("WebSocket 连接失败：%s", "WebSocket connection failed: %s", n.friendlyNetworkError(err))
	}
	n.mu.Lock()
	n.generation++
	generation := n.generation
	n.protocol = "websocket"
	n.role = "client"
	n.wsClient = ws
	n.connected = true
	n.connectedAt = time.Now()
	n.localAddr = "websocket"
	n.remoteAddr = u.Host
	n.rxBytes = 0
	n.txBytes = 0
	n.mu.Unlock()
	n.emitState("")
	go n.readWebSocketClient(ws, generation, u.Host)
	return n.GetStatus(), nil
}

func parseWebSocketURL(address string, server bool) (*url.URL, error) {
	u, err := url.Parse(strings.TrimSpace(address))
	if err != nil {
		return nil, fmt.Errorf("invalid WebSocket URL: %w", err)
	}
	if server {
		if u.Scheme != "ws" || u.Host == "" {
			return nil, errors.New("WebSocket server address must be ws://host:port/path")
		}
	} else if (u.Scheme != "ws" && u.Scheme != "wss") || u.Host == "" {
		return nil, errors.New("WebSocket address must be ws://host:port/path or wss://host:port/path")
	}
	return u, nil
}

func (n *NetworkService) acceptLoop(listener net.Listener, generation uint64) {
	for {
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		n.mu.Lock()
		if generation != n.generation || !n.connected {
			n.mu.Unlock()
			_ = conn.Close()
			return
		}
		peer := conn.RemoteAddr().String()
		n.tcpConns[conn] = peer
		n.mu.Unlock()
		n.emitState("")
		go n.readTCPServer(conn, generation, peer)
	}
}

func (n *NetworkService) readTCPClient(conn net.Conn, generation uint64) {
	buf := make([]byte, 8192)
	for {
		count, err := conn.Read(buf)
		if count > 0 {
			data := append([]byte(nil), buf[:count]...)
			n.addRx(count)
			n.emitData(data, conn.RemoteAddr().String(), false)
		}
		if err != nil {
			n.handleNetworkError(generation, err)
			return
		}
	}
}

func (n *NetworkService) readTCPServer(conn net.Conn, generation uint64, peer string) {
	buf := make([]byte, 8192)
	for {
		count, err := conn.Read(buf)
		if count > 0 {
			data := append([]byte(nil), buf[:count]...)
			n.addRx(count)
			n.emitData(data, peer, false)
		}
		if err != nil {
			n.dropTCP(conn)
			n.emitState("")
			return
		}
	}
}

func (n *NetworkService) readUDP(conn *net.UDPConn, generation uint64) {
	buf := make([]byte, 65535)
	for {
		count, addr, err := conn.ReadFromUDP(buf)
		if count > 0 {
			data := append([]byte(nil), buf[:count]...)
			n.mu.Lock()
			if generation == n.generation {
				n.rxBytes += int64(count)
				n.lastUDP = addr
				if n.remoteUDP == nil {
					n.remoteAddr = addr.String()
				}
			}
			n.mu.Unlock()
			n.emitData(data, addr.String(), false)
		}
		if err != nil {
			if errors.Is(err, net.ErrClosed) || generation != n.currentGeneration() {
				return
			}
			n.handleNetworkError(generation, err)
			return
		}
	}
}

func (n *NetworkService) readWebSocketClient(ws *websocket.Conn, generation uint64, peer string) {
	for {
		messageType, data, err := ws.Read(context.Background())
		if err == nil {
			n.addRx(len(data))
			n.emitData(data, peer, messageType == websocket.MessageBinary)
			continue
		}
		n.handleNetworkError(generation, err)
		return
	}
}

func (n *NetworkService) handleWebSocketUpgrade(w http.ResponseWriter, r *http.Request, generation uint64) {
	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
	if err != nil {
		return
	}
	peer := r.RemoteAddr
	n.mu.Lock()
	if generation != n.generation || !n.connected {
		n.mu.Unlock()
		_ = ws.CloseNow()
		return
	}
	n.wsConns[ws] = peer
	n.mu.Unlock()
	n.emitState("")
	go n.readWebSocketServer(ws, generation, peer)
}

func (n *NetworkService) readWebSocketServer(ws *websocket.Conn, generation uint64, peer string) {
	for {
		messageType, data, err := ws.Read(context.Background())
		if err == nil {
			n.addRx(len(data))
			n.emitData(data, peer, messageType == websocket.MessageBinary)
			continue
		}
		n.dropWS(ws)
		n.emitState("")
		return
	}
}

func (n *NetworkService) addRx(count int) {
	n.mu.Lock()
	n.rxBytes += int64(count)
	n.mu.Unlock()
}

func (n *NetworkService) dropTCP(conn net.Conn) {
	n.mu.Lock()
	delete(n.tcpConns, conn)
	n.mu.Unlock()
	_ = conn.Close()
}

func (n *NetworkService) dropWS(ws *websocket.Conn) {
	n.mu.Lock()
	delete(n.wsConns, ws)
	n.mu.Unlock()
	_ = ws.CloseNow()
}

func (n *NetworkService) currentGeneration() uint64 {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.generation
}

// SendBase64 sends a payload over the active network transport.
func (n *NetworkService) SendBase64(payload string, binary bool) (int, error) {
	raw, err := base64.StdEncoding.DecodeString(payload)
	if err != nil {
		return 0, n.errorf("发送数据格式无效", "Invalid send data")
	}
	if len(raw) == 0 {
		return 0, n.errorf("发送内容为空", "Nothing to send")
	}

	n.mu.Lock()
	if !n.connected {
		n.mu.Unlock()
		return 0, n.errorf("网络尚未连接", "Network is not connected")
	}
	protocol := n.protocol
	role := n.role
	conn := n.conn
	udp := n.udp
	remote := n.remoteUDP
	last := n.lastUDP
	wsClient := n.wsClient
	tcpConns := make([]net.Conn, 0, len(n.tcpConns))
	for item := range n.tcpConns {
		tcpConns = append(tcpConns, item)
	}
	wsConns := make([]*websocket.Conn, 0, len(n.wsConns))
	for item := range n.wsConns {
		wsConns = append(wsConns, item)
	}
	n.mu.Unlock()

	switch protocol {
	case "tcp":
		if conn != nil {
			if writeErr := writeAll(conn, raw); writeErr != nil {
				return 0, n.errorf("TCP 发送失败：%s", "TCP send failed: %s", n.friendlyNetworkError(writeErr))
			}
			n.addTx(len(raw))
			return len(raw), nil
		}
		if role != "server" || len(tcpConns) == 0 {
			return 0, n.errorf("没有已连接的 TCP 客户端", "No TCP clients are connected")
		}
		sent := 0
		for _, client := range tcpConns {
			if writeErr := writeAll(client, raw); writeErr != nil {
				n.dropTCP(client)
				continue
			}
			sent++
		}
		if sent == 0 {
			return 0, n.errorf("TCP 发送失败：没有可用客户端", "TCP send failed: no reachable clients")
		}
		n.addTx(len(raw))
		return len(raw), nil
	case "udp":
		if udp == nil {
			return 0, n.errorf("UDP 尚未打开", "UDP is not open")
		}
		target := remote
		if target == nil {
			target = last
		}
		if target == nil {
			return 0, n.errorf("请先设置 UDP 目标地址，或等待客户端数据", "Set a UDP target address or wait for client data")
		}
		count, writeErr := udp.WriteToUDP(raw, target)
		if writeErr != nil {
			return 0, n.errorf("UDP 发送失败：%s", "UDP send failed: %s", n.friendlyNetworkError(writeErr))
		}
		n.addTx(count)
		return count, nil
	case "websocket":
		messageType := websocket.MessageBinary
		if !binary {
			messageType = websocket.MessageText
		}
		if wsClient != nil {
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			if writeErr := wsClient.Write(ctx, messageType, raw); writeErr != nil {
				return 0, n.errorf("WebSocket 发送失败：%s", "WebSocket send failed: %s", n.friendlyNetworkError(writeErr))
			}
			n.addTx(len(raw))
			return len(raw), nil
		}
		if role != "server" || len(wsConns) == 0 {
			return 0, n.errorf("没有已连接的 WebSocket 客户端", "No WebSocket clients are connected")
		}
		sent := 0
		for _, client := range wsConns {
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			writeErr := client.Write(ctx, messageType, raw)
			cancel()
			if writeErr != nil {
				n.dropWS(client)
				continue
			}
			sent++
		}
		if sent == 0 {
			return 0, n.errorf("WebSocket 发送失败：没有可用客户端", "WebSocket send failed: no reachable clients")
		}
		n.addTx(len(raw))
		return len(raw), nil
	}
	return 0, n.errorf("当前协议不支持发送", "The current protocol cannot send")
}

func writeAll(conn net.Conn, data []byte) error {
	_ = conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
	defer conn.SetWriteDeadline(time.Time{})
	for len(data) > 0 {
		written, err := conn.Write(data)
		if written > 0 {
			data = data[written:]
		}
		if err != nil {
			return err
		}
		if written == 0 {
			return errors.New("write returned 0 bytes")
		}
	}
	return nil
}

func (n *NetworkService) addTx(count int) {
	n.mu.Lock()
	n.txBytes += int64(count)
	n.mu.Unlock()
}

// Close stops the active network transport.
func (n *NetworkService) Close() error {
	n.mu.Lock()
	wasConnected := n.connected
	n.generation++
	n.connected = false
	n.closeResourcesLocked()
	n.localAddr = ""
	n.remoteAddr = ""
	n.connectedAt = time.Time{}
	n.mu.Unlock()
	if wasConnected {
		n.emitState("")
	}
	return nil
}

func (n *NetworkService) closeResourcesLocked() {
	if n.listener != nil {
		_ = n.listener.Close()
		n.listener = nil
	}
	if n.conn != nil {
		_ = n.conn.Close()
		n.conn = nil
	}
	if n.udp != nil {
		_ = n.udp.Close()
		n.udp = nil
	}
	if n.wsClient != nil {
		_ = n.wsClient.CloseNow()
		n.wsClient = nil
	}
	for conn := range n.tcpConns {
		_ = conn.Close()
	}
	n.tcpConns = make(map[net.Conn]string)
	for ws := range n.wsConns {
		_ = ws.CloseNow()
	}
	n.wsConns = make(map[*websocket.Conn]string)
	if n.httpServer != nil {
		_ = n.httpServer.Close()
		n.httpServer = nil
	}
	if n.httpListener != nil {
		_ = n.httpListener.Close()
		n.httpListener = nil
	}
	n.remoteUDP = nil
	n.lastUDP = nil
}

func (n *NetworkService) handleNetworkError(generation uint64, err error) {
	if err == nil || errors.Is(err, net.ErrClosed) {
		return
	}
	n.mu.Lock()
	if generation != n.generation || !n.connected {
		n.mu.Unlock()
		return
	}
	n.generation++
	n.connected = false
	n.closeResourcesLocked()
	n.localAddr = ""
	n.remoteAddr = ""
	n.connectedAt = time.Time{}
	n.mu.Unlock()
	message := n.friendlyNetworkError(err)
	n.emitState(message)
}

// GetStatus returns a snapshot of the network transport.
func (n *NetworkService) GetStatus() NetworkStatus {
	n.mu.Lock()
	defer n.mu.Unlock()
	peers := 0
	if n.connected {
		switch n.protocol {
		case "tcp":
			if n.role == "server" {
				peers = len(n.tcpConns)
			} else {
				peers = 1
			}
		case "websocket":
			if n.role == "server" {
				peers = len(n.wsConns)
			} else {
				peers = 1
			}
		case "udp":
			peers = 1
		}
	}
	status := NetworkStatus{
		Connected:  n.connected,
		Protocol:   n.protocol,
		Role:       n.role,
		LocalAddr:  n.localAddr,
		RemoteAddr: n.remoteAddr,
		Peers:      peers,
		RxBytes:    n.rxBytes,
		TxBytes:    n.txBytes,
	}
	if n.connected && !n.connectedAt.IsZero() {
		status.ConnectedAt = n.connectedAt.UnixMilli()
	}
	return status
}

func (n *NetworkService) emitData(data []byte, peer string, binary bool) {
	if n.app == nil || len(data) == 0 {
		return
	}
	n.app.Event.Emit(networkDataEvent, NetworkDataEvent{
		Data:      base64.StdEncoding.EncodeToString(data),
		Timestamp: time.Now().UnixMilli(),
		Peer:      peer,
		Binary:    binary,
	})
}

func (n *NetworkService) emitState(message string) {
	if n.app == nil {
		return
	}
	n.app.Event.Emit(networkStateEvent, NetworkStateEvent{Status: n.GetStatus(), Error: message})
}

func (n *NetworkService) friendlyNetworkError(err error) string {
	if err == nil {
		return ""
	}
	if errors.Is(err, net.ErrClosed) || errors.Is(err, io.EOF) {
		return n.localize("连接已关闭", "Connection closed")
	}
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return n.localize("连接超时", "Connection timed out")
	}
	message := err.Error()
	lower := strings.ToLower(message)
	switch {
	case strings.Contains(lower, "connection refused"):
		return n.localize("连接被拒绝，目标端口未开放", "Connection refused; the target port is not open")
	case strings.Contains(lower, "no such host"):
		return n.localize("无法解析主机名", "Could not resolve the host name")
	case strings.Contains(lower, "network is unreachable"):
		return n.localize("网络不可达", "Network is unreachable")
	case strings.Contains(lower, "address already in use"):
		return n.localize("地址已被占用", "Address is already in use")
	case strings.Contains(lower, "i/o timeout"):
		return n.localize("连接超时", "Connection timed out")
	case strings.Contains(lower, "use of closed network connection"):
		return n.localize("连接已关闭", "Connection closed")
	case strings.Contains(lower, "forcibly closed"), strings.Contains(lower, "connection reset"), strings.Contains(lower, "broken pipe"), strings.Contains(lower, "wsarecv"), strings.Contains(lower, "wsasend"):
		return n.localize("连接已被对端关闭", "Connection closed by peer")
	case strings.Contains(lower, "actively refused"), strings.Contains(lower, "connectex"):
		return n.localize("连接被拒绝，目标端口未开放", "Connection refused; the target port is not open")
	}
	return message
}
