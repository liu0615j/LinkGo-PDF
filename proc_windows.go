//go:build windows

package main

import (
	"syscall"
	"unsafe"
)


// fatalBox 双击启动失败时弹中文提示（无控制台窗口也不能静默失败）。
func fatalBox(msg string) {
	user32 := syscall.NewLazyDLL("user32.dll")
	messageBox := user32.NewProc("MessageBoxW")
	t, _ := syscall.UTF16PtrFromString(AppName)
	m, _ := syscall.UTF16PtrFromString(msg)
	messageBox.Call(0, uintptr(unsafe.Pointer(m)), uintptr(unsafe.Pointer(t)), 0x00000010) // MB_ICONERROR
}


// shellOpen 用 Windows 的 ShellExecute 打开文件、文件夹或网址，
// 走系统默认软件。
func shellOpen(target string) {
	shell32 := syscall.NewLazyDLL("shell32.dll")
	shellExecute := shell32.NewProc("ShellExecuteW")
	verb, _ := syscall.UTF16PtrFromString("open")
	file, _ := syscall.UTF16PtrFromString(target)
	shellExecute.Call(0, uintptr(unsafe.Pointer(verb)), uintptr(unsafe.Pointer(file)), 0, 0, 1) // SW_SHOWNORMAL
}

func openURL(url string)    { shellOpen(url) }
