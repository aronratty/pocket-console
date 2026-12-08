package main

import (
	"context"
	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func handler(manager *RoomManager, cfg config) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("ok\n")) })
	if !cfg.Production {
		mux.Handle("GET /lan", lanHandler(cfg, func() lanInfo { return listLAN(cfg.LANHost) }))
	}
	mux.HandleFunc("GET /ws", func(w http.ResponseWriter, r *http.Request) {
		// The origin is checked by hand because the library's patterns cannot express the
		// development rule (derive from Host); InsecureSkipVerify only disables its own check.
		if !cfg.originAllowed(r) {
			http.Error(w, "origin not allowed", http.StatusForbidden)
			return
		}
		conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
		if err != nil {
			return
		}
		conn.SetReadLimit(4096)
		client := newClient(r.Context(), conn)
		client.ip = cfg.clientIP(r)
		defer func() { manager.disconnect(client); client.cancel(); conn.CloseNow() }()
		go client.writeLoop()
		window, count := time.Now(), 0
		for {
			kind, data, err := conn.Read(client.ctx)
			if err != nil {
				return
			}
			if time.Since(window) >= time.Second {
				window, count = time.Now(), 0
			}
			count++
			if count > 180 {
				client.send(failure("RATE_LIMITED", "Send at most 180 messages per second."))
				continue
			}
			if kind != websocket.MessageText {
				client.send(failure("BAD_MESSAGE", "Use JSON text messages."))
				continue
			}
			if err := manager.route(client, data); err != nil {
				client.send(err)
			}
		}
	})
	return mux
}

func (c *Client) writeLoop() {
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	defer c.cancel()
	for {
		select {
		case <-c.ctx.Done():
			return
		case message := <-c.out:
			ctx, cancel := context.WithTimeout(c.ctx, 2*time.Second)
			err := wsjson.Write(ctx, c.conn, message)
			cancel()
			if err != nil {
				return
			}
			if _, closed := message.(ConsoleClosed); closed {
				c.conn.Close(websocket.StatusNormalClosure, "Console closed")
				return
			}
		case <-ticker.C:
			ctx, cancel := context.WithTimeout(c.ctx, 5*time.Second)
			err := c.conn.Ping(ctx)
			cancel()
			if err != nil {
				return
			}
		}
	}
}

func main() {
	cfg, err := loadConfig(os.Getenv)
	if err != nil {
		log.Fatal(err)
	}
	manager := newRoomManager(time.Now)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() {
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				manager.sweep()
			case <-ctx.Done():
				return
			}
		}
	}()
	server := &http.Server{Addr: cfg.ListenAddr, Handler: handler(manager, cfg), ReadHeaderTimeout: 5 * time.Second}
	go func() {
		<-ctx.Done()
		manager.closeAll()
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		server.Shutdown(shutdown)
	}()
	mode := "development"
	if cfg.Production {
		mode = "production"
	}
	log.Printf("Pairing server listening on %s (%s, %d allowed origins)", cfg.ListenAddr, mode, len(cfg.Origins))
	if err := server.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatal(err)
	}
}
