// Command smoke exercises a running relay end to end: health, origin policy,
// console + controller pairing, token reconnect, and the join throttle.
//
//	go run ./cmd/smoke -ws wss://RELAY/ws -console-origin https://console.example -controller-origin https://controller.example
//
// It exits non-zero on the first failed check. The throttle check deliberately
// makes one wrong guess followed by one immediate retry, which blocks this IP for
// about a second (denied retries are not counted as failures).
package main

import (
	"context"
	"flag"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

type message = map[string]any

var failed bool

func check(name string, err error) {
	if err != nil {
		failed = true
		fmt.Printf("FAIL  %s: %v\n", name, err)
		finish()
	}
	fmt.Printf("ok    %s\n", name)
}
func finish() {
	if failed {
		os.Exit(1)
	}
}

func dial(ctx context.Context, wsURL, origin string) (*websocket.Conn, *http.Response, error) {
	header := http.Header{}
	if origin != "" {
		header.Set("Origin", origin)
	}
	return websocket.Dial(ctx, wsURL, &websocket.DialOptions{HTTPHeader: header})
}

// next reads until a message of one of the wanted types arrives.
func next(ctx context.Context, c *websocket.Conn, types ...string) (message, error) {
	for {
		var m message
		if err := wsjson.Read(ctx, c, &m); err != nil {
			return nil, fmt.Errorf("waiting for %v: %w", types, err)
		}
		got, _ := m["type"].(string)
		for _, t := range types {
			if got == t {
				return m, nil
			}
		}
	}
}

func main() {
	wsURL := flag.String("ws", "", "relay WebSocket URL, e.g. wss://relay.fly.dev/ws")
	consoleOrigin := flag.String("console-origin", "", "an allowed console origin")
	controllerOrigin := flag.String("controller-origin", "", "an allowed controller origin")
	flag.Parse()
	if *wsURL == "" || *consoleOrigin == "" || *controllerOrigin == "" {
		flag.Usage()
		os.Exit(2)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	u, err := url.Parse(*wsURL)
	check("parse -ws", err)
	health := *u
	health.Scheme, health.Path = map[string]string{"wss": "https", "ws": "http"}[u.Scheme], "/healthz"
	resp, err := http.Get(health.String())
	if err == nil {
		defer resp.Body.Close()
		if resp.StatusCode != 200 {
			err = fmt.Errorf("status %d", resp.StatusCode)
		}
	}
	check("GET "+health.String(), err)

	_, resp, err = dial(ctx, *wsURL, "https://evil.example")
	if err == nil || resp == nil || resp.StatusCode != http.StatusForbidden {
		err = fmt.Errorf("untrusted origin was not refused with 403 (err=%v)", err)
	} else {
		err = nil
	}
	check("untrusted origin refused", err)

	console, _, err := dial(ctx, *wsURL, *consoleOrigin)
	check("console origin accepted", err)
	defer console.CloseNow()
	check("CREATE_CONSOLE", wsjson.Write(ctx, console, message{"type": "CREATE_CONSOLE"}))
	created, err := next(ctx, console, "CONSOLE_CREATED")
	check("CONSOLE_CREATED", err)
	code, _ := created["roomCode"].(string)

	phone, _, err := dial(ctx, *wsURL, *controllerOrigin)
	check("controller origin accepted", err)
	check("JOIN_CONSOLE", wsjson.Write(ctx, phone, message{"type": "JOIN_CONSOLE", "roomCode": code}))
	joined, err := next(ctx, phone, "CONTROLLER_JOINED", "ERROR")
	check("CONTROLLER_JOINED", err)
	if joined["type"] != "CONTROLLER_JOINED" {
		check("CONTROLLER_JOINED", fmt.Errorf("got %v", joined))
	}
	token, _ := joined["reconnectToken"].(string)
	slot := joined["playerSlot"]

	phone.CloseNow() // the phone browser is killed
	again, _, err := dial(ctx, *wsURL, *controllerOrigin)
	check("controller redial", err)
	defer again.CloseNow()
	check("RECONNECT_CONTROLLER", wsjson.Write(ctx, again, message{"type": "RECONNECT_CONTROLLER", "roomCode": code, "reconnectToken": token}))
	back, err := next(ctx, again, "CONTROLLER_JOINED", "ERROR")
	check("reconnect answered", err)
	if back["type"] != "CONTROLLER_JOINED" || back["reconnected"] != true || back["playerSlot"] != slot {
		check("reconnect restores the same slot", fmt.Errorf("got %v, want slot %v", back, slot))
	}
	check("reconnect restores the same slot", nil)

	// Throttle: one wrong code is a normal error; an immediate second attempt is refused.
	wrongCode := "000000"
	if code == wrongCode {
		wrongCode = "000001"
	}
	guesser, _, err := dial(ctx, *wsURL, *controllerOrigin)
	check("guesser connects", err)
	defer guesser.CloseNow()
	check("wrong code sent", wsjson.Write(ctx, guesser, message{"type": "JOIN_CONSOLE", "roomCode": wrongCode}))
	first, err := next(ctx, guesser, "ERROR")
	check("wrong code answered", err)
	if first["code"] != "ROOM_NOT_FOUND" {
		check("wrong code gives ROOM_NOT_FOUND", fmt.Errorf("got %v", first))
	}
	check("immediate retry sent", wsjson.Write(ctx, guesser, message{"type": "JOIN_CONSOLE", "roomCode": wrongCode}))
	second, err := next(ctx, guesser, "ERROR")
	check("retry answered", err)
	if second["code"] != "TOO_MANY_ATTEMPTS" || !strings.Contains(fmt.Sprint(second["message"]), "Try again") {
		check("immediate retry is throttled", fmt.Errorf("got %v", second))
	}
	check("immediate retry is throttled", nil)
	fmt.Println("\nall checks passed")
}
