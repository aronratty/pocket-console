package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func env(values map[string]string) func(string) string {
	return func(key string) string { return values[key] }
}
func request(host, origin string) *http.Request {
	r := httptest.NewRequest("GET", "http://"+host+"/ws", nil)
	r.Host = host
	if origin != "" {
		r.Header.Set("Origin", origin)
	}
	return r
}

const consoleOrigin = "https://pocket-console.vercel.app"
const controllerOrigin = "https://pocket-controller.vercel.app"

func TestLoadConfigProductionRequiresOrigins(t *testing.T) {
	for name, origins := range map[string]string{"empty": "", "blank entries": " , ,", "wildcard": consoleOrigin + ",*", "glob": "https://*.vercel.app"} {
		if _, err := loadConfig(env(map[string]string{"APP_ENV": "production", "ALLOWED_ORIGINS": origins})); err == nil {
			t.Errorf("%s: production accepted ALLOWED_ORIGINS=%q", name, origins)
		}
	}
	cfg, err := loadConfig(env(map[string]string{"APP_ENV": "production", "ALLOWED_ORIGINS": consoleOrigin + ", " + controllerOrigin + "/", "LISTEN_ADDR": "0.0.0.0:8080"}))
	if err != nil || !cfg.Production || len(cfg.Origins) != 2 || cfg.ListenAddr != "0.0.0.0:8080" {
		t.Fatalf("cfg=%+v err=%v", cfg, err)
	}
}

func TestLoadConfigDevelopmentDefaults(t *testing.T) {
	cfg, err := loadConfig(env(nil))
	if err != nil || cfg.Production || cfg.ListenAddr != "127.0.0.1:8080" || len(cfg.Origins) == 0 {
		t.Fatalf("cfg=%+v err=%v", cfg, err)
	}
	if _, err := loadConfig(env(map[string]string{"APP_ENV": "prod"})); err == nil {
		t.Fatal("unknown APP_ENV must be an error, not silently development")
	}
}

func TestProductionOriginsAreExact(t *testing.T) {
	cfg := config{Production: true, Origins: []string{consoleOrigin, controllerOrigin}}
	for origin, want := range map[string]bool{
		consoleOrigin: true, controllerOrigin: true, "HTTPS://Pocket-Console.vercel.app": true,
		"https://evil.vercel.app": false, "https://pocket-console.vercel.app.evil.example": false,
		"http://pocket-console.vercel.app": false, "https://pocket-console.vercel.app:8443": false, "null": false,
	} {
		if got := cfg.originAllowed(request("relay.fly.dev", origin)); got != want {
			t.Errorf("origin %q: got %v want %v", origin, got, want)
		}
	}
	// Host-derived dev rule never applies in production, and LAN_HOST is ignored there.
	cfg.LANHost = "192.168.1.10"
	for _, origin := range []string{"http://relay.fly.dev:3001", "http://192.168.1.10:3001"} {
		if cfg.originAllowed(request("relay.fly.dev", origin)) {
			t.Errorf("production accepted %q", origin)
		}
	}
}

func TestMissingOriginIsAllowedForNonBrowserClients(t *testing.T) {
	if !(config{Production: true, Origins: []string{consoleOrigin}}).originAllowed(request("relay.fly.dev", "")) {
		t.Fatal("clients without an Origin header (smoke test, curl) are not a cross-site risk")
	}
}

func TestDevOriginDerivedFromHost(t *testing.T) {
	cfg := config{}
	for _, tc := range []struct {
		host, origin string
		want         bool
	}{
		{"192.168.1.77:8080", "http://192.168.1.77:3001", true},
		{"192.168.1.77:8080", "http://192.168.1.77:3000", true},
		{"100.118.13.164:8080", "http://100.118.13.164:3001", true},
		{"Aarons-MacBook-Pro-7.local:8080", "http://aarons-macbook-pro-7.local:3000", true},
		{"localhost:8080", "http://localhost:3001", true},
		{"[::1]:8080", "http://[::1]:3001", true},
		{"192.168.1.77:8080", "http://192.168.1.78:3001", false},  // different machine
		{"192.168.1.77:8080", "http://192.168.1.77:4000", false},  // not a Pocket Console port
		{"192.168.1.77:8080", "https://192.168.1.77:3001", false}, // dev is plain http
		{"192.168.1.77:8080", "http://192.168.1.77", false},       // no port
		{"192.168.1.77:8080", "https://untrusted.example", false},
	} {
		if got := cfg.originAllowed(request(tc.host, tc.origin)); got != tc.want {
			t.Errorf("Host %s Origin %s: got %v want %v", tc.host, tc.origin, got, tc.want)
		}
	}
}

func TestDevRejectsDNSRebinding(t *testing.T) {
	// An attacker's page on attacker.example that re-resolves to the laptop sends Host and Origin with the same name.
	if (config{}).originAllowed(request("attacker.example:8080", "http://attacker.example:3001")) {
		t.Fatal("DNS rebinding: matching Host/Origin on an arbitrary DNS name must be rejected")
	}
	if (config{}).originAllowed(request("evil.localhost.attacker.example:8080", "http://evil.localhost.attacker.example:3000")) {
		t.Fatal("suffix trick accepted")
	}
}

func TestExplicitOriginsAndLANHostStillWorkInDev(t *testing.T) {
	cfg := config{Origins: []string{"http://localhost:3001"}, LANHost: "laptop.example.net"}
	if !cfg.originAllowed(request("whatever:8080", "http://localhost:3001")) {
		t.Fatal("explicit ALLOWED_ORIGINS entry must be accepted")
	}
	if !cfg.originAllowed(request("laptop.example.net:8080", "http://laptop.example.net:3000")) {
		t.Fatal("LAN_HOST override must be accepted even when it is a DNS name")
	}
}

func TestClientIPUsesFlyHeaderOnlyInProduction(t *testing.T) {
	r := request("relay.fly.dev", "")
	r.RemoteAddr = "172.16.0.5:4444"
	r.Header.Set("Fly-Client-IP", "203.0.113.9")
	if got := (config{Production: true}).clientIP(r); got != "203.0.113.9" {
		t.Fatalf("production ip = %q", got)
	}
	if got := (config{}).clientIP(r); got != "172.16.0.5" {
		t.Fatalf("dev must ignore a spoofable header, got %q", got)
	}
	r.Header.Del("Fly-Client-IP")
	if got := (config{Production: true}).clientIP(r); got != "172.16.0.5" {
		t.Fatalf("fallback = %q", got)
	}
	r.RemoteAddr = "[2001:db8::1]:5555"
	if got := (config{}).clientIP(r); got != "2001:db8::1" {
		t.Fatalf("ipv6 = %q", got)
	}
}

func TestIsLocalName(t *testing.T) {
	for name, want := range map[string]bool{"localhost": true, "127.0.0.1": true, "192.168.0.2": true, "::1": true, "mac.local": true, "x.localhost": true, "example.com": false, "local": false, "mac.local.evil.com": false, "": false} {
		if got := isLocalName(name); got != want {
			t.Errorf("%q: got %v want %v", name, got, want)
		}
	}
}
