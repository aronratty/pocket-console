package main

import (
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
)

// config selects between two origin policies.
//
// Production (APP_ENV=production, the Fly deployment): only the exact origins in
// ALLOWED_ORIGINS may open a WebSocket; startup fails if that list is empty or
// contains a wildcard.
//
// Development (default, `pnpm dev` on a LAN): the allowlist is derived from the
// request's own Host at runtime, so a changed IP or adapter needs no restart.
type config struct {
	Production bool
	ListenAddr string
	Origins    []string // ALLOWED_ORIGINS, as given
	LANHost    string   // LAN_HOST manual override (development only)
}

const defaultDevOrigins = "http://localhost:3000,http://localhost:3001,http://127.0.0.1:3000,http://127.0.0.1:3001"

func loadConfig(getenv func(string) string) (config, error) {
	cfg := config{ListenAddr: getenv("LISTEN_ADDR"), LANHost: strings.TrimSpace(getenv("LAN_HOST"))}
	switch env := strings.TrimSpace(getenv("APP_ENV")); env {
	case "production":
		cfg.Production = true
	case "", "development":
	default:
		return cfg, fmt.Errorf("APP_ENV must be \"production\" or \"development\", got %q", env)
	}
	if cfg.ListenAddr == "" {
		cfg.ListenAddr = "127.0.0.1:8080"
	}
	raw := getenv("ALLOWED_ORIGINS")
	if raw == "" && !cfg.Production {
		raw = defaultDevOrigins
	}
	for _, origin := range strings.Split(raw, ",") {
		if origin = strings.TrimSpace(origin); origin != "" {
			if cfg.Production && strings.Contains(origin, "*") {
				return cfg, fmt.Errorf("ALLOWED_ORIGINS must list exact origins, got %q", origin)
			}
			cfg.Origins = append(cfg.Origins, origin)
		}
	}
	if cfg.Production && len(cfg.Origins) == 0 {
		return cfg, fmt.Errorf("APP_ENV=production requires ALLOWED_ORIGINS (comma-separated exact origins, e.g. https://console.example,https://controller.example)")
	}
	return cfg, nil
}

func normalizeOrigin(origin string) string {
	return strings.TrimRight(strings.ToLower(strings.TrimSpace(origin)), "/")
}

// originAllowed is checked by hand (the WebSocket library's patterns cannot express
// the Host-derived development rule). Requests without an Origin header come from
// non-browser clients, which are not a cross-site risk.
func (c config) originAllowed(r *http.Request) bool {
	origin := normalizeOrigin(r.Header.Get("Origin"))
	if origin == "" {
		return true
	}
	for _, allowed := range c.Origins {
		if normalizeOrigin(allowed) == origin {
			return true
		}
	}
	if c.Production {
		return false
	}
	if host := strings.ToLower(c.LANHost); host != "" {
		for _, port := range []string{"3000", "3001"} {
			if origin == "http://"+net.JoinHostPort(host, port) || origin == "http://"+host+":"+port {
				return true
			}
		}
	}
	u, err := url.Parse(origin)
	if err != nil || u.Scheme != "http" || (u.Port() != "3000" && u.Port() != "3001") {
		return false
	}
	// The page must have been served from the same machine the relay is reached on.
	// Only IP literals and local names qualify: with an arbitrary DNS name, an attacker's
	// page that rebinds its name to this machine would satisfy Host == Origin.
	host := strings.ToLower(u.Hostname())
	return isLocalName(host) && host == strings.ToLower(hostname(r.Host))
}

func hostname(hostport string) string {
	if h, _, err := net.SplitHostPort(hostport); err == nil {
		return h
	}
	return strings.Trim(hostport, "[]")
}

func isLocalName(host string) bool {
	if host == "" {
		return false
	}
	if net.ParseIP(host) != nil {
		return true
	}
	host = strings.ToLower(host)
	return host == "localhost" || (strings.HasSuffix(host, ".local") && len(host) > len(".local")) || (strings.HasSuffix(host, ".localhost") && len(host) > len(".localhost"))
}

// clientIP identifies the peer for join throttling. Behind Fly's proxy the socket
// address is the proxy, so production trusts Fly-Client-IP (which Fly sets and
// overwrites). Elsewhere the header is spoofable and ignored.
func (c config) clientIP(r *http.Request) string {
	if c.Production {
		if ip := strings.TrimSpace(r.Header.Get("Fly-Client-IP")); ip != "" {
			return ip
		}
	}
	return hostname(r.RemoteAddr)
}
