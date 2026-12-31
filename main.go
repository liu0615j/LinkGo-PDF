// 链行离线 PDF 工具箱：Windows 单文件，双击打开独立窗口中文面板。
// 只监听 127.0.0.1；文件在浏览器里本地处理，不上传、不联网。
package main

import (
	"crypto/rand"
	"crypto/subtle"
	"embed"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	AppName    = "链行离线 PDF 工具箱"
	AppVersion = "0.1.2"
	basePort   = 18771
)

//go:embed panel.html panel.js core.js
var panelFS embed.FS

//go:embed assets
var assetsFS embed.FS

type app struct {
	token string
	port  int
	srv   *http.Server

	showMu     sync.Mutex
	showWindow func()
}

func main() {
	noOpen := flag.Bool("no-open", false, "不自动打开面板（测试用）")
	browserFlag := flag.Bool("browser", false, "改用系统浏览器打开面板（排查用）")
	portFlag := flag.Int("port", basePort, "端口")
	flag.Parse()

	// 已有新版独立窗口在运行就把它唤到前面，不再开第二个；
	// 只有旧版在后台时不退回浏览器，直接开新版独立窗口（换个空端口）。
	if !*noOpen && !*browserFlag {
		for p := *portFlag; p < *portFlag+10; p++ {
			if pingInstance(p) && showInstance(p) {
				return
			}
		}
	} else {
		for p := *portFlag; p < *portFlag+10; p++ {
			if pingInstance(p) {
				if *browserFlag {
					openURL(fmt.Sprintf("http://127.0.0.1:%d/", p))
				}
				return
			}
		}
	}

	a := &app{token: newToken()}
	var ln net.Listener
	for p := *portFlag; p < *portFlag+10; p++ {
		l, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", p))
		if err == nil {
			ln, a.port = l, p
			break
		}
	}
	if ln == nil {
		fatalBox("端口都被占了，关掉占用端口的软件或重启电脑再试。")
		return
	}

	a.srv = &http.Server{Handler: a.routes()}
	go func() { _ = a.srv.Serve(ln) }()
	url := fmt.Sprintf("http://127.0.0.1:%d/", a.port)
	if *noOpen {
		select {}
	}
	if *browserFlag {
		openURL(url)
		select {}
	}
	configDir, err := os.UserConfigDir()
	if err != nil || configDir == "" {
		configDir = os.TempDir()
	}
	// 独立窗口打开面板，不进浏览器；关掉窗口就是退出软件。
	if err := runPanelWindow(url, filepath.Join(configDir, "LinkGoPDF"), a.registerShow); err != nil {
		openURL(url)
		select {}
	}
	_ = a.srv.Close()
}

func newToken() string {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return fmt.Sprintf("%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(b)
}

func pingInstance(port int) bool {
	client := &http.Client{Timeout: 600 * time.Millisecond}
	resp, err := client.Get(fmt.Sprintf("http://127.0.0.1:%d/api/ping", port))
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	var v struct {
		App string `json:"app"`
	}
	return json.NewDecoder(resp.Body).Decode(&v) == nil && v.App == "linkgo-pdf"
}

func (a *app) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/", a.handlePanel)
	mux.HandleFunc("/panel.js", a.serveEmbedded("panel.js", "text/javascript; charset=utf-8"))
	mux.HandleFunc("/core.js", a.serveEmbedded("core.js", "text/javascript; charset=utf-8"))
	assets, _ := fs.Sub(assetsFS, "assets")
	mux.Handle("/assets/", http.StripPrefix("/assets/", http.FileServer(http.FS(assets))))
	mux.HandleFunc("/api/ping", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"app":"linkgo-pdf","version":%q}`, AppVersion)
	})
	mux.HandleFunc("/api/window/show", a.handleWindowShow)
	mux.HandleFunc("/api/exit", a.handleExit)
	return mux
}

func (a *app) handlePanel(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/" {
		http.NotFound(w, r)
		return
	}
	data, err := panelFS.ReadFile("panel.html")
	if err != nil {
		http.Error(w, "面板文件缺失", http.StatusInternalServerError)
		return
	}
	html := strings.Replace(string(data), "__TOKEN_VALUE__", a.token, 1)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	fmt.Fprint(w, html)
}

func (a *app) serveEmbedded(name, contentType string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		data, err := panelFS.ReadFile(name)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", contentType)
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write(data)
	}
}

func (a *app) handleExit(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost ||
		subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Token")), []byte(a.token)) != 1 {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	fmt.Fprint(w, `{"ok":true}`)
	go func() {
		time.Sleep(300 * time.Millisecond)
		_ = a.srv.Close()
		os.Exit(0)
	}()
}

// showInstance 请已运行的实例把独立窗口唤到前面；旧版没有这个接口返回 false。
func showInstance(port int) bool {
	client := &http.Client{Timeout: 800 * time.Millisecond}
	resp, err := client.Get(fmt.Sprintf("http://127.0.0.1:%d/api/window/show", port))
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	return resp.StatusCode == http.StatusOK
}

func (a *app) registerShow(show func()) {
	a.showMu.Lock()
	a.showWindow = show
	a.showMu.Unlock()
}

func (a *app) handleWindowShow(w http.ResponseWriter, r *http.Request) {
	a.showMu.Lock()
	show := a.showWindow
	a.showMu.Unlock()
	if show == nil {
		http.NotFound(w, r)
		return
	}
	show()
	w.Header().Set("Content-Type", "application/json")
	fmt.Fprint(w, `{"ok":true}`)
}
