package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"github.com/coder/websocket"
	"math/big"
	"sync"
	"time"
)

const reconnectGrace = 30 * time.Second

// Client is one connection. Player survives it for reconnectGrace.
type Client struct {
	conn     *websocket.Conn
	ctx      context.Context
	cancel   context.CancelFunc
	out      chan any
	role     string
	room     *Room
	playerID string
	ip       string // peer address used for join throttling; empty means unthrottled
}

func newClient(parent context.Context, conn *websocket.Conn) *Client {
	ctx, cancel := context.WithCancel(parent)
	return &Client{conn: conn, ctx: ctx, cancel: cancel, out: make(chan any, 256)}
}
func (c *Client) send(message any) {
	select {
	case <-c.ctx.Done():
		return
	default:
	}
	// No network I/O under a room lock. Disconnect slow peers instead of growing a backlog.
	select {
	case c.out <- message:
	default:
		c.cancel()
	}
}

type Player struct {
	id           string
	slot         int
	tokenHash    [32]byte
	client       *Client
	expiresAt    time.Time
	lastSequence uint64
	hasSequence  bool
}
type Room struct {
	mu        sync.Mutex
	code      string
	sessionID string
	console   *Client
	primaryID string
	players   map[int]*Player
	closed    bool
}
type RoomManager struct {
	mu       sync.Mutex // Protects only the directory.
	rooms    map[string]*Room
	now      func() time.Time
	throttle *joinThrottle
}

func newRoomManager(now func() time.Time) *RoomManager {
	return &RoomManager{rooms: make(map[string]*Room), now: now, throttle: newJoinThrottle(now)}
}
func randomID() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}
func (m *RoomManager) lookup(code string) *Room {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.rooms[code]
}
func (m *RoomManager) create(c *Client) *ProtocolError {
	if c.room != nil {
		return failure("ALREADY_PAIRED", "This connection already belongs to a room.")
	}
	session, err := randomID()
	if err != nil {
		return failure("INTERNAL_ERROR", "Could not create a session.")
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	// Generation and reservation are atomic.
	for attempts := 0; attempts < 100; attempts++ {
		n, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
		if err != nil {
			return failure("INTERNAL_ERROR", "Could not generate a room code.")
		}
		code := fmt.Sprintf("%06d", n.Int64())
		if m.rooms[code] != nil {
			continue
		}
		room := &Room{code: code, sessionID: session, console: c, players: make(map[int]*Player)}
		m.rooms[code] = room
		c.role, c.room = "console", room
		c.send(ConsoleCreated{"CONSOLE_CREATED", session, code, maxControllers})
		c.send(RoomState{"ROOM_STATE", []ControllerInfo{}})
		return nil
	}
	return failure("INTERNAL_ERROR", "Room codes are temporarily unavailable.")
}
func (m *RoomManager) join(c *Client, code, token string) *ProtocolError {
	if c.room != nil {
		return failure("ALREADY_PAIRED", "This connection already belongs to a room.")
	}
	if wait, ok := m.throttle.begin(c.ip); !ok {
		return failure("TOO_MANY_ATTEMPTS", throttleMessage(wait))
	}
	err := m.attemptJoin(c, code, token)
	// Only wrong codes and wrong tokens count as guesses; everything else refunds the attempt.
	if err == nil || (err.Code != "ROOM_NOT_FOUND" && err.Code != "INVALID_TOKEN") {
		m.throttle.forgive(c.ip)
	}
	return err
}
func (m *RoomManager) attemptJoin(c *Client, code, token string) *ProtocolError {
	room := m.lookup(code)
	if room == nil {
		return failure("ROOM_NOT_FOUND", "That console is no longer available. Check its room code.")
	}
	room.mu.Lock()
	defer room.mu.Unlock()
	if room.closed {
		return failure("ROOM_NOT_FOUND", "That console has closed.")
	}
	if room.expireLocked(m.now()) {
		room.broadcastLocked()
	}
	var player *Player
	reconnected := token != ""
	if reconnected {
		hash := sha256.Sum256([]byte(token))
		for _, p := range room.players {
			if p.tokenHash == hash {
				player = p
				break
			}
		}
		if player == nil {
			return failure("INVALID_TOKEN", "Your reconnect window has ended. Join again for a new slot.")
		}
		// Late cleanup from the old socket cannot disconnect its replacement (pointer check below).
		if old := player.client; old != nil {
			go func() {
				if old.conn != nil {
					old.conn.Close(websocket.StatusCode(4001), "Controller resumed in another tab")
				}
				old.cancel()
			}()
		}
	} else {
		slot := 0
		for i := 1; i <= maxControllers; i++ {
			if room.players[i] == nil {
				slot = i
				break
			}
		}
		if slot == 0 {
			return failure("ROOM_FULL", "All four slots are occupied or reserved for reconnecting players.")
		}
		var err error
		token, err = randomID()
		if err != nil {
			return failure("INTERNAL_ERROR", "Could not create a reconnect token.")
		}
		id, err := randomID()
		if err != nil {
			return failure("INTERNAL_ERROR", "Could not create a controller identity.")
		}
		player = &Player{id: "ctrl_" + id, slot: slot, tokenHash: sha256.Sum256([]byte(token))}
		room.players[slot] = player
	}
	player.client, player.expiresAt, player.hasSequence = c, time.Time{}, false
	c.role, c.room, c.playerID = "controller", room, player.id
	if room.primaryID == "" {
		room.primaryID = player.id
	}
	c.send(ControllerJoined{"CONTROLLER_JOINED", player.id, player.slot, room.primaryID == player.id, token, room.code, reconnected})
	room.broadcastLocked()
	return nil
}
func (r *Room) stateLocked() RoomState {
	state := RoomState{Type: "ROOM_STATE", Controllers: []ControllerInfo{}}
	for i := 1; i <= maxControllers; i++ {
		if p := r.players[i]; p != nil {
			state.Controllers = append(state.Controllers, ControllerInfo{p.id, p.slot, r.primaryID == p.id, p.client != nil})
		}
	}
	return state
}
func (r *Room) broadcastLocked() {
	state := r.stateLocked()
	r.console.send(state)
	for _, p := range r.players {
		if p.client != nil {
			p.client.send(state)
		}
	}
}
func (r *Room) expireLocked(now time.Time) bool {
	changed := false
	for slot, p := range r.players {
		if p.client == nil && !p.expiresAt.IsZero() && !now.Before(p.expiresAt) {
			if r.primaryID == p.id {
				r.primaryID = ""
			}
			delete(r.players, slot)
			changed = true
		}
	}
	if r.primaryID == "" {
		for i := 1; i <= maxControllers; i++ {
			if p := r.players[i]; p != nil && p.client != nil {
				r.primaryID = p.id
				break
			}
		}
	}
	return changed
}
func (m *RoomManager) input(c *Client, input Input) *ProtocolError {
	if c.role != "controller" || c.room == nil {
		return failure("NOT_PAIRED", "Join a console before sending input.")
	}
	r := c.room
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed {
		return failure("ROOM_NOT_FOUND", "That console has closed.")
	}
	for _, p := range r.players {
		if p.id == c.playerID && p.client == c {
			if p.hasSequence && input.Sequence <= p.lastSequence {
				return nil
			}
			p.lastSequence, p.hasSequence = input.Sequence, true
			// Identity comes from the paired socket, never the input payload.
			r.console.send(ForwardedInput{"CONTROLLER_INPUT_FORWARDED", p.id, input})
			return nil
		}
	}
	return failure("NOT_PAIRED", "This connection has been replaced.")
}
func (m *RoomManager) disconnect(c *Client) {
	if c.room == nil {
		return
	}
	r := c.room
	r.mu.Lock()
	if r.closed {
		r.mu.Unlock()
		return
	}
	if c.role == "console" {
		r.closed = true
		for _, p := range r.players {
			if p.client != nil {
				p.client.send(ConsoleClosed{"CONSOLE_CLOSED"})
			}
		}
		r.mu.Unlock()
		m.mu.Lock()
		if m.rooms[r.code] == r {
			delete(m.rooms, r.code)
		}
		m.mu.Unlock()
		return
	}
	for _, p := range r.players {
		if p.id == c.playerID && p.client == c {
			p.client = nil
			p.expiresAt = m.now().Add(reconnectGrace)
			r.broadcastLocked()
			break
		}
	}
	r.mu.Unlock()
}
func (m *RoomManager) snapshot() []*Room {
	m.mu.Lock()
	defer m.mu.Unlock()
	rooms := make([]*Room, 0, len(m.rooms))
	for _, r := range m.rooms {
		rooms = append(rooms, r)
	}
	return rooms
}
func (m *RoomManager) sweep() {
	m.throttle.sweep()
	for _, r := range m.snapshot() {
		r.mu.Lock()
		if !r.closed && r.expireLocked(m.now()) {
			r.broadcastLocked()
		}
		r.mu.Unlock()
	}
}
func (m *RoomManager) closeAll() {
	for _, r := range m.snapshot() {
		r.mu.Lock()
		r.console.cancel()
		for _, p := range r.players {
			if p.client != nil {
				p.client.cancel()
			}
		}
		r.mu.Unlock()
	}
}
