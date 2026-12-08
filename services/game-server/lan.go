package main

import (
	"encoding/json"
	"net"
	"net/http"
	"os"
	"regexp"
	"sort"
	"strings"
)

// Development-only discovery of the addresses a phone could use to reach this
// laptop. It runs per request, so changing Wi-Fi networks or adapters needs no
// restart: the console polls /lan and re-renders its QR code.

type lanAddress struct {
	Interface string `json:"interface"`
	IP        string `json:"ip"`
	score     int
}
type lanInfo struct {
	Addresses []lanAddress `json:"addresses"`
	Hostname  string       `json:"hostname"` // mDNS name such as Mac.local; survives IP changes
}
type lanIface struct {
	Name  string
	Flags net.Flags
	Addrs []net.IP
}

// Virtual, tunnel, VPN, container and peer-to-peer adapters are never a phone's route to the laptop.
var virtualInterface = regexp.MustCompile(`^(utun|ppp|ipsec|gif|stf|awdl|llw|ap\d|bridge|vmnet|vboxnet|docker|veth|br-|virbr|tailscale|zt|anpi|tun|tap|wg)`)
var wifiInterface = regexp.MustCompile(`^(en|wlan|wl)`)

// rankInterfaces returns plausible IPv4 LAN addresses, best first: the primary Wi-Fi
// interface (en0), then other Ethernet/Wi-Fi interfaces, with RFC1918 ranges ahead of
// others at equal rank. Carrier-grade NAT space (100.64.0.0/10) is accepted because
// some real Wi-Fi networks use it. Equal scores keep their input order.
func rankInterfaces(ifaces []lanIface) []lanAddress {
	var out []lanAddress
	for _, in := range ifaces {
		if in.Flags&net.FlagUp == 0 || in.Flags&(net.FlagLoopback|net.FlagPointToPoint) != 0 || virtualInterface.MatchString(in.Name) {
			continue
		}
		for _, ip := range in.Addrs {
			v4 := ip.To4()
			if v4 == nil || v4.IsLoopback() || v4.IsUnspecified() || v4.IsLinkLocalUnicast() || v4.IsMulticast() {
				continue
			}
			score := 10
			switch {
			case in.Name == "en0":
				score = 100
			case wifiInterface.MatchString(in.Name):
				score = 50
			}
			if v4.IsPrivate() {
				score += 5
			}
			out = append(out, lanAddress{Interface: in.Name, IP: v4.String(), score: score})
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].score > out[j].score })
	return out
}

func lanInfoFor(ifaces []lanIface, hostname, lanHost string) lanInfo {
	addresses := rankInterfaces(ifaces)
	if lanHost != "" {
		kept := []lanAddress{{Interface: "override", IP: lanHost}}
		for _, a := range addresses {
			if a.IP != lanHost {
				kept = append(kept, a)
			}
		}
		addresses = kept
	}
	if addresses == nil {
		addresses = []lanAddress{}
	}
	return lanInfo{Addresses: addresses, Hostname: mdnsHostname(hostname)}
}

// mdnsHostname turns a machine hostname into its .local form (first label only).
func mdnsHostname(hostname string) string {
	label, _, _ := strings.Cut(strings.TrimSpace(hostname), ".")
	if label == "" {
		return ""
	}
	return label + ".local"
}

func listLAN(lanHost string) lanInfo {
	var ifaces []lanIface
	if all, err := net.Interfaces(); err == nil {
		for _, in := range all {
			item := lanIface{Name: in.Name, Flags: in.Flags}
			if addrs, err := in.Addrs(); err == nil {
				for _, a := range addrs {
					if ipnet, ok := a.(*net.IPNet); ok {
						item.Addrs = append(item.Addrs, ipnet.IP)
					}
				}
			}
			ifaces = append(ifaces, item)
		}
	}
	hostname, _ := os.Hostname()
	return lanInfoFor(ifaces, hostname, lanHost)
}

// lanHandler serves GET /lan. It reveals the laptop's addresses, so it is only
// registered in development and only answers origins the relay already trusts.
func lanHandler(cfg config, info func() lanInfo) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !cfg.originAllowed(r) {
			http.Error(w, "origin not allowed", http.StatusForbidden)
			return
		}
		if origin := r.Header.Get("Origin"); origin != "" {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Add("Vary", "Origin")
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(info())
	})
}
