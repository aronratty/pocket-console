package main

import (
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
)

const up = net.FlagUp | net.FlagBroadcast | net.FlagMulticast

func iface(name string, flags net.Flags, ips ...string) lanIface {
	i := lanIface{Name: name, Flags: flags}
	for _, ip := range ips {
		i.Addrs = append(i.Addrs, net.ParseIP(ip))
	}
	return i
}
func ips(list []lanAddress) []string {
	out := []string{}
	for _, a := range list {
		out = append(out, a.IP)
	}
	return out
}
func equal(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func TestRankPrefersWifiOverVirtual(t *testing.T) {
	got := ips(rankInterfaces([]lanIface{
		iface("utun3", up|net.FlagPointToPoint, "10.8.0.2"),
		iface("bridge100", up, "192.168.64.1"),
		iface("docker0", up, "172.17.0.1"),
		iface("vmnet8", up, "192.168.100.1"),
		iface("tailscale0", up, "100.101.102.103"),
		iface("en0", up, "100.118.13.164"),
	}))
	if !equal(got, []string{"100.118.13.164"}) {
		t.Fatalf("got %v, want only the Wi-Fi address", got)
	}
}

func TestRankAcceptsCGNATOnWifi(t *testing.T) {
	// This laptop's real Wi-Fi is in 100.64.0.0/10, which is not RFC1918.
	if got := ips(rankInterfaces([]lanIface{iface("en0", up, "100.118.13.164")})); !equal(got, []string{"100.118.13.164"}) {
		t.Fatalf("got %v", got)
	}
}

func TestRankSkipsLinkLocalLoopbackDownAndIPv6(t *testing.T) {
	got := rankInterfaces([]lanIface{
		iface("lo0", net.FlagUp|net.FlagLoopback, "127.0.0.1"),
		iface("en1", up, "169.254.12.9"),
		iface("en2", net.FlagBroadcast, "192.168.1.5"), // not up
		iface("en3", up, "fe80::1", "2001:db8::2"),
	})
	if len(got) != 0 {
		t.Fatalf("got %v, want nothing", got)
	}
}

func TestRankKeepsMultiplePlausibleWifiFirst(t *testing.T) {
	got := ips(rankInterfaces([]lanIface{
		iface("en5", up, "10.0.0.7"),
		iface("en0", up, "192.168.1.20"),
		iface("en1", up, "172.20.0.3"),
	}))
	if !equal(got, []string{"192.168.1.20", "10.0.0.7", "172.20.0.3"}) {
		t.Fatalf("got %v: en0 first, others kept in a stable order", got)
	}
}

func TestRankPrefersPrivateRangesAmongNonPrimary(t *testing.T) {
	got := ips(rankInterfaces([]lanIface{iface("en7", up, "100.64.1.1"), iface("en6", up, "192.168.9.9")}))
	if !equal(got, []string{"192.168.9.9", "100.64.1.1"}) {
		t.Fatalf("got %v", got)
	}
}

func TestLANHostOverrideFirst(t *testing.T) {
	info := lanInfoFor([]lanIface{iface("en0", up, "192.168.1.20")}, "Mac.local", "10.9.9.9")
	if len(info.Addresses) != 2 || info.Addresses[0].IP != "10.9.9.9" || info.Addresses[0].Interface != "override" || info.Addresses[1].IP != "192.168.1.20" {
		t.Fatalf("got %+v", info.Addresses)
	}
	// The override is not duplicated when it equals a detected address.
	info = lanInfoFor([]lanIface{iface("en0", up, "192.168.1.20")}, "Mac.local", "192.168.1.20")
	if len(info.Addresses) != 1 || info.Addresses[0].Interface != "override" {
		t.Fatalf("got %+v", info.Addresses)
	}
}

func TestMDNSHostname(t *testing.T) {
	for in, want := range map[string]string{
		"Aarons-MacBook-Pro-7.local": "Aarons-MacBook-Pro-7.local",
		"Aarons-MacBook-Pro-7":       "Aarons-MacBook-Pro-7.local",
		"host.example.lan":           "host.local",
		"":                           "",
	} {
		if got := mdnsHostname(in); got != want {
			t.Errorf("%q: got %q want %q", in, got, want)
		}
	}
}

func lanRequest(handler http.Handler, host, origin string) *httptest.ResponseRecorder {
	r := httptest.NewRequest("GET", "http://"+host+"/lan", nil)
	r.Host = host
	if origin != "" {
		r.Header.Set("Origin", origin)
	}
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, r)
	return w
}

func TestLANEndpointOnlyInDevelopment(t *testing.T) {
	m := newRoomManager(newFakeClock().now)
	if w := lanRequest(handler(m, config{Production: true, Origins: []string{"https://c.example"}}), "relay.fly.dev", "https://c.example"); w.Code != http.StatusNotFound {
		t.Fatalf("production /lan = %d, want 404", w.Code)
	}
	w := lanRequest(handler(m, config{}), "localhost:8080", "http://localhost:3000")
	if w.Code != http.StatusOK || w.Header().Get("Access-Control-Allow-Origin") != "http://localhost:3000" || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("dev /lan = %d headers %v", w.Code, w.Header())
	}
}

func TestLANEndpointRejectsUntrustedOrigin(t *testing.T) {
	w := lanRequest(handler(newRoomManager(newFakeClock().now), config{}), "192.168.1.5:8080", "https://untrusted.example")
	if w.Code != http.StatusForbidden || w.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatalf("got %d %v", w.Code, w.Header())
	}
}
