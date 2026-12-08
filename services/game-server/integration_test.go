package main

import (
	"context"
	"encoding/json"
	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func dialTest(t *testing.T, url string) (*websocket.Conn, context.Context) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	t.Cleanup(cancel)
	c, _, err := websocket.Dial(ctx, url, &websocket.DialOptions{HTTPHeader: http.Header{"Origin": []string{"http://localhost:3001"}}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { c.CloseNow() })
	return c, ctx
}
func readType[T any](t *testing.T, ctx context.Context, c *websocket.Conn, kind string) T {
	t.Helper()
	for {
		var envelope map[string]any
		if err := wsjson.Read(ctx, c, &envelope); err != nil {
			t.Fatal(err)
		}
		if envelope["type"] == kind {
			data, err := json.Marshal(envelope)
			if err != nil {
				t.Fatal(err)
			}
			var value T
			if err := json.Unmarshal(data, &value); err != nil {
				t.Fatal(err)
			}
			return value
		}
	}
}
func TestWebSocketTwoPlayersRelayAndReconnect(t *testing.T) {
	m := newRoomManager(time.Now)
	server := httptest.NewServer(handler(m, config{Origins: []string{"http://localhost:3001"}}))
	defer server.Close()
	url := "ws" + strings.TrimPrefix(server.URL, "http") + "/ws"
	console, ctx := dialTest(t, url)
	if err := wsjson.Write(ctx, console, map[string]string{"type": "CREATE_CONSOLE"}); err != nil {
		t.Fatal(err)
	}
	room := readType[ConsoleCreated](t, ctx, console, "CONSOLE_CREATED")
	first, ctx1 := dialTest(t, url)
	wsjson.Write(ctx1, first, map[string]string{"type": "JOIN_CONSOLE", "roomCode": room.RoomCode})
	one := readType[ControllerJoined](t, ctx1, first, "CONTROLLER_JOINED")
	second, ctx2 := dialTest(t, url)
	wsjson.Write(ctx2, second, map[string]string{"type": "JOIN_CONSOLE", "roomCode": room.RoomCode})
	two := readType[ControllerJoined](t, ctx2, second, "CONTROLLER_JOINED")
	if !one.IsPrimary || two.IsPrimary || one.PlayerSlot == two.PlayerSlot {
		t.Fatal("bad player assignment")
	}
	for i, c := range []*websocket.Conn{first, second} {
		if err := wsjson.Write(ctx, c, map[string]any{"type": "CONTROLLER_INPUT", "sequence": 0, "leftStick": Vec{float64(i), -.5}, "rightStick": Vec{0, .5}, "buttons": []string{"ZOOM", "DUAL"}}); err != nil {
			t.Fatal(err)
		}
	}
	seen := map[string]bool{}
	for range 2 {
		frame := readType[ForwardedInput](t, ctx, console, "CONTROLLER_INPUT_FORWARDED")
		seen[frame.ControllerID] = true
	}
	if !seen[one.ControllerID] || !seen[two.ControllerID] {
		t.Fatal("input identity mixed")
	}
	first.CloseNow()
	for {
		state := readType[RoomState](t, ctx, console, "ROOM_STATE")
		disconnected := false
		for _, p := range state.Controllers {
			if p.ControllerID == one.ControllerID && !p.Connected {
				disconnected = true
			}
		}
		if disconnected {
			break
		}
	}
	resumed, ctx3 := dialTest(t, url)
	wsjson.Write(ctx3, resumed, map[string]string{"type": "RECONNECT_CONTROLLER", "roomCode": room.RoomCode, "reconnectToken": one.ReconnectToken})
	again := readType[ControllerJoined](t, ctx3, resumed, "CONTROLLER_JOINED")
	if !again.IsPrimary || !again.Reconnected || again.ControllerID != one.ControllerID || again.PlayerSlot != one.PlayerSlot {
		t.Fatal("reconnect lost identity")
	}
}
func TestRejectUntrustedWebSocketOrigin(t *testing.T) {
	server := httptest.NewServer(handler(newRoomManager(time.Now), config{Origins: []string{"http://localhost:3001"}}))
	defer server.Close()
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	c, response, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http")+"/ws", &websocket.DialOptions{HTTPHeader: http.Header{"Origin": []string{"https://untrusted.example"}}})
	if c != nil {
		c.CloseNow()
	}
	if err == nil || response == nil || response.StatusCode != http.StatusForbidden {
		t.Fatalf("untrusted origin accepted: %v", err)
	}
}
