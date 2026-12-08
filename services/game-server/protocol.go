package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"regexp"
)

// Wire shapes mirror packages/protocol/schema.json. Contract fixtures test both implementations.
const maxControllers = 4
const maxSequence = uint64(9007199254740991)

// Gesture actions the phone can report. Games decide what each one does.
var allowedButtons = map[string]bool{"UTILITY": true, "SHOOT": true, "ZOOM": true, "SUPER": true, "DUAL": true}

var roomCodePattern = regexp.MustCompile(`^[0-9]{6}$`)

type Vec struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
}
type Input struct {
	Sequence   uint64   `json:"sequence"`
	LeftStick  Vec      `json:"leftStick"`
	RightStick Vec      `json:"rightStick"`
	Buttons    []string `json:"buttons"`
}
type ControllerInfo struct {
	ControllerID string `json:"controllerId"`
	PlayerSlot   int    `json:"playerSlot"`
	IsPrimary    bool   `json:"isPrimary"`
	Connected    bool   `json:"connected"`
}
type ConsoleCreated struct {
	Type           string `json:"type"`
	SessionID      string `json:"sessionId"`
	RoomCode       string `json:"roomCode"`
	MaxControllers int    `json:"maxControllers"`
}
type ControllerJoined struct {
	Type           string `json:"type"`
	ControllerID   string `json:"controllerId"`
	PlayerSlot     int    `json:"playerSlot"`
	IsPrimary      bool   `json:"isPrimary"`
	ReconnectToken string `json:"reconnectToken"`
	RoomCode       string `json:"roomCode"`
	Reconnected    bool   `json:"reconnected"`
}
type RoomState struct {
	Type        string           `json:"type"`
	Controllers []ControllerInfo `json:"controllers"`
}
type ForwardedInput struct {
	Type         string `json:"type"`
	ControllerID string `json:"controllerId"`
	Input
}
type ConsoleClosed struct {
	Type string `json:"type"`
}
type ProtocolError struct {
	Type    string `json:"type"`
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (e *ProtocolError) Error() string            { return e.Code + ": " + e.Message }
func failure(code, message string) *ProtocolError { return &ProtocolError{"ERROR", code, message} }
func strictJSON(data []byte, target any) error {
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		return err
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		return fmt.Errorf("expected one JSON object")
	}
	return nil
}

type command struct {
	Type     string
	RoomCode string
	Token    string
	Input    Input
}

func decodeCommand(data []byte) (command, error) {
	var header struct {
		Type string `json:"type"`
	}
	if err := json.Unmarshal(data, &header); err != nil {
		return command{}, err
	}
	result := command{Type: header.Type}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(data, &fields); err != nil {
		return result, err
	}
	keys := map[string][]string{
		"CREATE_CONSOLE": {"type"}, "JOIN_CONSOLE": {"type", "roomCode"},
		"RECONNECT_CONTROLLER": {"type", "roomCode", "reconnectToken"},
		"CONTROLLER_INPUT":     {"type", "sequence", "leftStick", "rightStick", "buttons"},
	}[header.Type]
	if len(fields) != len(keys) || len(keys) == 0 {
		return result, fmt.Errorf("unexpected message fields")
	}
	for _, key := range keys {
		if raw, ok := fields[key]; !ok || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
			return result, fmt.Errorf("missing required field %s", key)
		}
	}
	if header.Type == "CONTROLLER_INPUT" {
		for _, name := range []string{"leftStick", "rightStick"} {
			var stick map[string]json.RawMessage
			if err := json.Unmarshal(fields[name], &stick); err != nil {
				return result, err
			}
			if len(stick) != 2 || stick["x"] == nil || stick["y"] == nil {
				return result, fmt.Errorf("%s requires x and y", name)
			}
		}
	}
	switch header.Type {
	case "CREATE_CONSOLE":
		if err := strictJSON(data, &header); err != nil {
			return result, err
		}
	case "JOIN_CONSOLE":
		var m struct {
			Type     string `json:"type"`
			RoomCode string `json:"roomCode"`
		}
		if err := strictJSON(data, &m); err != nil {
			return result, err
		}
		result.RoomCode = m.RoomCode
		if !roomCodePattern.MatchString(m.RoomCode) {
			return result, fmt.Errorf("room code must have six digits")
		}
	case "RECONNECT_CONTROLLER":
		var m struct {
			Type     string `json:"type"`
			RoomCode string `json:"roomCode"`
			Token    string `json:"reconnectToken"`
		}
		if err := strictJSON(data, &m); err != nil {
			return result, err
		}
		result.RoomCode, result.Token = m.RoomCode, m.Token
		if !roomCodePattern.MatchString(m.RoomCode) || len(m.Token) != 43 {
			return result, fmt.Errorf("invalid reconnect request")
		}
	case "CONTROLLER_INPUT":
		// Pointers distinguish missing/null required fields from legitimate zero input.
		type stick struct {
			X *float64 `json:"x"`
			Y *float64 `json:"y"`
		}
		var m struct {
			Type       string    `json:"type"`
			Sequence   *uint64   `json:"sequence"`
			LeftStick  *stick    `json:"leftStick"`
			RightStick *stick    `json:"rightStick"`
			Buttons    *[]string `json:"buttons"`
		}
		if err := strictJSON(data, &m); err != nil {
			return result, err
		}
		if m.Sequence == nil || *m.Sequence > maxSequence || m.Buttons == nil {
			return result, fmt.Errorf("missing or invalid controller state")
		}
		var sticks [2]Vec
		for i, s := range []*stick{m.LeftStick, m.RightStick} {
			if s == nil || s.X == nil || s.Y == nil {
				return result, fmt.Errorf("missing or invalid controller state")
			}
			if math.Abs(*s.X) > 1 || math.Abs(*s.Y) > 1 {
				return result, fmt.Errorf("controller state outside allowed range")
			}
			sticks[i] = Vec{*s.X, *s.Y}
		}
		if len(*m.Buttons) > len(allowedButtons) {
			return result, fmt.Errorf("controller state outside allowed range")
		}
		seen := make(map[string]bool, len(*m.Buttons))
		for _, button := range *m.Buttons {
			if !allowedButtons[button] {
				return result, fmt.Errorf("unknown button action")
			}
			if seen[button] {
				return result, fmt.Errorf("duplicate button action")
			}
			seen[button] = true
		}
		result.Input = Input{*m.Sequence, sticks[0], sticks[1], *m.Buttons}
	default:
		return result, fmt.Errorf("unknown message type")
	}
	return result, nil
}
func (m *RoomManager) route(c *Client, data []byte) *ProtocolError {
	cmd, err := decodeCommand(data)
	if err != nil {
		return failure("BAD_MESSAGE", "Invalid message: "+err.Error())
	}
	switch cmd.Type {
	case "CREATE_CONSOLE":
		return m.create(c)
	case "JOIN_CONSOLE":
		return m.join(c, cmd.RoomCode, "")
	case "RECONNECT_CONTROLLER":
		return m.join(c, cmd.RoomCode, cmd.Token)
	case "CONTROLLER_INPUT":
		return m.input(c, cmd.Input)
	}
	return nil
}
