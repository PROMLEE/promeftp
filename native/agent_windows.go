// Windows counterpart of agent-cli.swift. Only the GUI owns SSH credentials.
package main

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"syscall"
	"time"
	"unsafe"
)

func fail(code string, status int) {
	fmt.Printf("{\"version\":1,\"error\":\"%s\"}\n", code)
	os.Exit(status)
}

type blob struct {
	Size uint32
	Data *byte
}

func protect(input []byte, encrypt bool) []byte {
	if len(input) == 0 || len(input) > 4096 {
		fail("INVALID_TOKEN", 1)
	}
	name := "CryptUnprotectData"
	if encrypt {
		name = "CryptProtectData"
	}
	in := blob{uint32(len(input)), &input[0]}
	var out blob
	ok, _, _ := syscall.NewLazyDLL("crypt32.dll").NewProc(name).Call(uintptr(unsafe.Pointer(&in)), 0, 0, 0, 0, 1, uintptr(unsafe.Pointer(&out)))
	if ok == 0 {
		fail("INVALID_TOKEN", 1)
	}
	defer syscall.LocalFree(syscall.Handle(uintptr(unsafe.Pointer(out.Data))))
	return append([]byte(nil), unsafe.Slice(out.Data, out.Size)...)
}

func main() {
	args := os.Args[1:]
	valid := regexp.MustCompile("^[A-Za-z0-9_-]{43}$")
	if len(args) == 1 && args[0] == "--protect-token" {
		raw, err := io.ReadAll(io.LimitReader(os.Stdin, 44))
		if err != nil || !valid.Match(raw) {
			fail("INVALID_TOKEN", 1)
		}
		json.NewEncoder(os.Stdout).Encode(protect(raw, true))
		return
	}
	if len(args) < 2 {
		fail("USAGE", 2)
	}
	method := args[0] + "." + args[1]
	fields, ok := map[string][]string{
		"profiles.list": {}, "session.open": {"profile", "mode"}, "session.status": {"session"}, "session.close": {"session"},
		"session.wait": {"session", "timeout"}, "sftp.list": {"session", "path"}, "sftp.stat": {"session", "path"},
		"sftp.download": {"session", "path"}, "ssh.run": {"session", "task"}, "ssh.command": {"session", "command"}, "events.list": {"session", "after"},
	}[method]
	if !ok {
		fail("USAGE", 2)
	}
	params := map[string]any{}
	for i := 2; i < len(args); i++ {
		if args[i] == "--json" {
			continue
		}
		key := ""
		for _, field := range fields {
			if args[i] == "--"+field {
				key = field
			}
		}
		i++
		if key == "" || params[key] != nil || i >= len(args) {
			fail("USAGE", 2)
		}
		if key == "timeout" || key == "after" {
			n, err := strconv.Atoi(args[i])
			if err != nil || n < 0 || (key == "timeout" && (n < 1000 || n > 25000)) {
				fail("USAGE", 2)
			}
			params[key] = n
		} else {
			params[key] = args[i]
		}
	}
	for _, key := range fields {
		if key != "after" && key != "timeout" && params[key] == nil {
			fail("USAGE", 2)
		}
	}
	root, err := os.UserConfigDir()
	if err != nil {
		fail("APP_OFFLINE", 4)
	}
	dir := filepath.Join(root, "PromeFTP", "agent")
	token := os.Getenv("PROMEFTP_AGENT_TOKEN")
	if token == "" {
		var saved struct{ Protected []byte }
		raw, err := os.ReadFile(filepath.Join(dir, "skill-token.json"))
		if err != nil || json.Unmarshal(raw, &saved) != nil {
			fail("TOKEN_REQUIRED", 3)
		}
		token = string(protect(saved.Protected, false))
	}
	if !valid.MatchString(token) {
		fail("INVALID_TOKEN", 3)
	}
	var endpoint struct {
		Pipe string
		PID  uint32
	}
	raw, err := os.ReadFile(filepath.Join(dir, "endpoint.json"))
	if err != nil || json.Unmarshal(raw, &endpoint) != nil || !regexp.MustCompile("^"+regexp.QuoteMeta("\\\\.\\pipe\\promeftp-")+"[a-f0-9-]{36}$").MatchString(endpoint.Pipe) {
		fail("APP_OFFLINE", 4)
	}
	time.AfterFunc(125*time.Second, func() { fail("TIMEOUT", 4) })
	name, _ := syscall.UTF16PtrFromString(endpoint.Pipe)
	// SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION prevents impersonation.
	h, err := syscall.CreateFile(name, syscall.GENERIC_READ|syscall.GENERIC_WRITE, 0, nil, syscall.OPEN_EXISTING, 0x110000, 0)
	if err != nil {
		fail("APP_OFFLINE", 4)
	}
	defer syscall.CloseHandle(h)
	var server uint32
	result, _, _ := syscall.NewLazyDLL("kernel32.dll").NewProc("GetNamedPipeServerProcessId").Call(uintptr(h), uintptr(unsafe.Pointer(&server)))
	if result == 0 || server != endpoint.PID {
		fail("UNSAFE_SOCKET", 1)
	}
	data, _ := json.Marshal(map[string]any{"version": 1, "method": method, "token": token, "params": params})
	if len(data) >= 16384 {
		fail("REQUEST_LIMIT", 2)
	}
	var n uint32
	if syscall.WriteFile(h, append(data, 10), &n, nil) != nil || int(n) != len(data)+1 {
		fail("SOCKET_ERROR", 1)
	}
	var response []byte
	buf := make([]byte, 8192)
	for {
		err := syscall.ReadFile(h, buf, &n, nil)
		if err != nil || n == 0 {
			fail("SOCKET_ERROR", 1)
		}
		response = append(response, buf[:n]...)
		if len(response) > 2*1024*1024 {
			fail("RESPONSE_LIMIT", 1)
		}
		if response[len(response)-1] == 10 {
			break
		}
	}
	var msg struct {
		Version int
		Error   string
		Data    json.RawMessage
	}
	if json.Unmarshal(response, &msg) != nil || msg.Version != 1 {
		fail("INVALID_RESPONSE", 1)
	}
	os.Stdout.Write(response)
	if msg.Error != "" {
		os.Exit(1)
	}
	var status struct {
		ExitCode  int
		Truncated bool
	}
	if json.Unmarshal(msg.Data, &status) == nil && (status.ExitCode != 0 || status.Truncated) {
		os.Exit(5)
	}
}
