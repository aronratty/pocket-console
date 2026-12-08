package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

func testClient(t *testing.T) *Client {
	t.Helper()
	c := newClient(context.Background(), nil)
	t.Cleanup(c.cancel)
	return c
}
func testRoom(t *testing.T, m *RoomManager) (*Client, string) {
	t.Helper()
	c := testClient(t)
	if err := m.create(c); err != nil {
		t.Fatal(err)
	}
	ack := (<-c.out).(ConsoleCreated)
	<-c.out
	return c, ack.RoomCode
}
func testJoin(t *testing.T, m *RoomManager, code string) (*Client, ControllerJoined) {
	t.Helper()
	c := testClient(t)
	if err := m.join(c, code, ""); err != nil {
		t.Fatal(err)
	}
	ack := (<-c.out).(ControllerJoined)
	return c, ack
}
func drain(c *Client) {
	for {
		select {
		case <-c.out:
		default:
			return
		}
	}
}

func TestSimultaneousJoinsExactlyOnePrimary(t *testing.T) {
	m := newRoomManager(time.Now)
	_, code := testRoom(t, m)
	const attempts = 24
	clients := make([]*Client, attempts)
	for i := range clients {
		clients[i] = testClient(t)
	}
	start := make(chan struct{})
	results := make(chan *ProtocolError, attempts)
	var wg sync.WaitGroup
	for _, c := range clients {
		wg.Add(1)
		go func(c *Client) { defer wg.Done(); <-start; results <- m.join(c, code, "") }(c)
	}
	close(start)
	wg.Wait()
	close(results)
	successes, full := 0, 0
	for err := range results {
		if err == nil {
			successes++
		} else if err.Code == "ROOM_FULL" {
			full++
		} else {
			t.Fatal(err)
		}
	}
	if successes != 4 || full != 20 {
		t.Fatalf("joined=%d full=%d", successes, full)
	}
	room := m.lookup(code)
	room.mu.Lock()
	defer room.mu.Unlock()
	primary := 0
	slots := map[int]bool{}
	for _, p := range room.players {
		if p.id == room.primaryID {
			primary++
		}
		if slots[p.slot] {
			t.Fatal("duplicate slot")
		}
		slots[p.slot] = true
	}
	if primary != 1 {
		t.Fatalf("primary count=%d", primary)
	}
}
func TestReconnectGraceAndPrimaryPromotion(t *testing.T) {
	for _, elapsed := range []time.Duration{29 * time.Second, 30 * time.Second, 31 * time.Second} {
		t.Run(elapsed.String(), func(t *testing.T) {
			now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
			m := newRoomManager(func() time.Time { return now })
			_, code := testRoom(t, m)
			first, ack := testJoin(t, m, code)
			_, second := testJoin(t, m, code)
			m.disconnect(first)
			now = now.Add(elapsed)
			resumed := testClient(t)
			err := m.join(resumed, code, ack.ReconnectToken)
			if elapsed < reconnectGrace {
				if err != nil {
					t.Fatal(err)
				}
				got := (<-resumed.out).(ControllerJoined)
				if !got.Reconnected || got.PlayerSlot != ack.PlayerSlot || got.ControllerID != ack.ControllerID || !got.IsPrimary {
					t.Fatalf("wrong identity: %+v", got)
				}
			} else {
				if err == nil || err.Code != "INVALID_TOKEN" {
					t.Fatalf("expected expired token, got %v", err)
				}
				r := m.lookup(code)
				if r.primaryID != second.ControllerID {
					t.Fatal("remaining player was not promoted")
				}
				_, fresh := testJoin(t, m, code)
				if fresh.PlayerSlot != 1 || fresh.IsPrimary || fresh.ControllerID == ack.ControllerID {
					t.Fatalf("wrong fresh join: %+v", fresh)
				}
			}
		})
	}
}
func TestSweepExpiresReservedSlots(t *testing.T) {
	now := time.Now()
	m := newRoomManager(func() time.Time { return now })
	console, code := testRoom(t, m)
	first, _ := testJoin(t, m, code)
	m.disconnect(first)
	drain(console)
	now = now.Add(reconnectGrace)
	m.sweep()
	state := (<-console.out).(RoomState)
	if len(state.Controllers) != 0 {
		t.Fatal("expired player remains")
	}
}
func TestOldSocketCleanupCannotDisconnectReplacement(t *testing.T) {
	m := newRoomManager(time.Now)
	console, code := testRoom(t, m)
	old, ack := testJoin(t, m, code)
	resumed := testClient(t)
	if err := m.join(resumed, code, ack.ReconnectToken); err != nil {
		t.Fatal(err)
	}
	m.disconnect(old)
	drain(console)
	if err := m.input(old, Input{1, Vec{1, 0}, Vec{}, []string{}}); err == nil || err.Code != "NOT_PAIRED" {
		t.Fatalf("old connection accepted: %v", err)
	}
	if err := m.input(resumed, Input{0, Vec{1, 0}, Vec{}, []string{}}); err != nil {
		t.Fatal(err)
	}
	forwarded := (<-console.out).(ForwardedInput)
	if forwarded.ControllerID != ack.ControllerID {
		t.Fatal("identity changed")
	}
	if !resumed.room.stateLocked().Controllers[0].Connected {
		t.Fatal("old cleanup removed replacement")
	}
}
func TestRoomCodeUniquenessConcurrent(t *testing.T) {
	m := newRoomManager(time.Now)
	const count = 500
	clients := make([]*Client, count)
	for i := range clients {
		clients[i] = testClient(t)
	}
	codes := make(chan string, count)
	errs := make(chan error, count)
	var wg sync.WaitGroup
	for _, c := range clients {
		wg.Add(1)
		go func(c *Client) {
			defer wg.Done()
			if err := m.create(c); err != nil {
				errs <- err
				return
			}
			codes <- (<-c.out).(ConsoleCreated).RoomCode
		}(c)
	}
	wg.Wait()
	close(codes)
	close(errs)
	for err := range errs {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for code := range codes {
		if !roomCodePattern.MatchString(code) || seen[code] {
			t.Fatalf("invalid or repeated %q", code)
		}
		seen[code] = true
	}
	if len(seen) != count {
		t.Fatal(len(seen))
	}
}
func TestRoomIsolationAndInputIdentity(t *testing.T) {
	m := newRoomManager(time.Now)
	console, code := testRoom(t, m)
	other, _ := testRoom(t, m)
	c, ack := testJoin(t, m, code)
	drain(console)
	spoof := fmt.Sprintf(`{"type":"CONTROLLER_INPUT","controllerId":"someone-else","sequence":1,"leftStick":{"x":1,"y":0},"rightStick":{"x":0,"y":0},"buttons":[]}`)
	if err := m.route(c, []byte(spoof)); err == nil || err.Code != "BAD_MESSAGE" {
		t.Fatal("accepted client-selected identity")
	}
	input := Input{4, Vec{.7, -.2}, Vec{-.3, .9}, []string{"ZOOM", "SHOOT"}}
	if err := m.input(c, input); err != nil {
		t.Fatal(err)
	}
	frame := (<-console.out).(ForwardedInput)
	if frame.ControllerID != ack.ControllerID || frame.Input.Sequence != 4 {
		t.Fatalf("wrong input %+v", frame)
	}
	if err := m.input(c, input); err != nil {
		t.Fatal(err)
	}
	select {
	case <-console.out:
		t.Fatal("duplicate sequence forwarded")
	default:
	}
	select {
	case <-other.out:
		t.Fatal("input leaked to other room")
	default:
	}
	if err := m.input(testClient(t), input); err == nil || err.Code != "NOT_PAIRED" {
		t.Fatal("unpaired input allowed")
	}
}
func TestConsoleDisconnectClosesRoom(t *testing.T) {
	m := newRoomManager(time.Now)
	console, code := testRoom(t, m)
	c, _ := testJoin(t, m, code)
	drain(c)
	m.disconnect(console)
	if m.lookup(code) != nil {
		t.Fatal("closed room remains")
	}
	if _, ok := (<-c.out).(ConsoleClosed); !ok {
		t.Fatal("controller not notified")
	}
	if err := m.join(testClient(t), code, ""); err == nil || err.Code != "ROOM_NOT_FOUND" {
		t.Fatal("joined closed room")
	}
}
func TestInvalidTokenCannotClaimIdentity(t *testing.T) {
	m := newRoomManager(time.Now)
	_, code := testRoom(t, m)
	c, _ := testJoin(t, m, code)
	m.disconnect(c)
	if err := m.join(testClient(t), code, strings.Repeat("x", 43)); err == nil || err.Code != "INVALID_TOKEN" {
		t.Fatal("forged token accepted")
	}
}
func TestSharedClientContract(t *testing.T) {
	data, err := os.ReadFile("../../packages/protocol/fixtures.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixtures struct {
		Valid   []json.RawMessage `json:"valid"`
		Invalid []json.RawMessage `json:"invalid"`
	}
	if err := json.Unmarshal(data, &fixtures); err != nil {
		t.Fatal(err)
	}
	for i, data := range fixtures.Valid {
		if _, err := decodeCommand(data); err != nil {
			t.Errorf("valid %d: %v", i, err)
		}
	}
	for i, data := range fixtures.Invalid {
		if _, err := decodeCommand(data); err == nil {
			t.Errorf("invalid %d accepted: %s", i, data)
		}
	}
}

func TestServerWireContract(t *testing.T) {
	data, err := os.ReadFile("../../packages/protocol/server-fixtures.json")
	if err != nil {
		t.Fatal(err)
	}
	var expected []json.RawMessage
	if err := json.Unmarshal(data, &expected); err != nil {
		t.Fatal(err)
	}
	actual := []any{
		ConsoleCreated{"CONSOLE_CREATED", "session", "123456", 4},
		ControllerJoined{"CONTROLLER_JOINED", "ctrl_1", 1, true, strings.Repeat("x", 43), "123456", false},
		RoomState{"ROOM_STATE", []ControllerInfo{{"ctrl_1", 1, true, true}}}, RoomState{"ROOM_STATE", []ControllerInfo{}},
		ForwardedInput{"CONTROLLER_INPUT_FORWARDED", "ctrl_1", Input{0, Vec{.5, -.5}, Vec{.25, -.75}, []string{"UTILITY", "ZOOM"}}},
		ConsoleClosed{"CONSOLE_CLOSED"}, failure("ROOM_FULL", "Room is full."),
		failure("TOO_MANY_ATTEMPTS", throttleMessage(time.Second)),
	}
	if len(expected) != len(actual) {
		t.Fatal("server fixture coverage differs")
	}
	for i, value := range actual {
		encoded, err := json.Marshal(value)
		if err != nil {
			t.Fatal(err)
		}
		var got, want any
		json.Unmarshal(encoded, &got)
		json.Unmarshal(expected[i], &want)
		if !reflect.DeepEqual(got, want) {
			t.Errorf("message %d: got %s want %s", i, encoded, expected[i])
		}
	}
}
