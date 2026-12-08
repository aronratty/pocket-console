package main

import (
	"fmt"
	"sync"
	"time"
)

// joinThrottle slows down guessing of six-digit room codes and reconnect tokens.
// Failures are counted per client IP and decay only with time; a successful join
// never clears earlier failures, so an attacker cannot reset the counter by
// joining a room they own.
const (
	throttleWindow   = 15 * time.Minute // entries expire this long after the last failure
	throttleMaxFails = 10               // this many failures within the window blocks the IP for the whole window
	throttleMaxDelay = 30 * time.Second
)

type throttleEntry struct {
	fails       int
	lastFail    time.Time
	nextAllowed time.Time
}

type joinThrottle struct {
	mu      sync.Mutex
	now     func() time.Time
	entries map[string]*throttleEntry
}

func newJoinThrottle(now func() time.Time) *joinThrottle {
	return &joinThrottle{now: now, entries: make(map[string]*throttleEntry)}
}

// liveLocked returns the entry for ip, dropping it if the window has passed.
func (t *joinThrottle) liveLocked(ip string) *throttleEntry {
	e := t.entries[ip]
	if e != nil && !t.now().Before(e.lastFail.Add(throttleWindow)) {
		delete(t.entries, ip)
		return nil
	}
	return e
}

func (t *joinThrottle) failLocked(ip string) {
	now := t.now()
	e := t.liveLocked(ip)
	if e == nil {
		e = &throttleEntry{}
		t.entries[ip] = e
	}
	e.fails++
	e.lastFail = now
	if e.fails >= throttleMaxFails {
		e.nextAllowed = now.Add(throttleWindow)
		return
	}
	delay := time.Second << (e.fails - 1)
	if delay > throttleMaxDelay {
		delay = throttleMaxDelay
	}
	e.nextAllowed = now.Add(delay)
}

// check reports whether ip may attempt a join now, without recording anything.
func (t *joinThrottle) check(ip string) (time.Duration, bool) {
	if ip == "" {
		return 0, true
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if e := t.liveLocked(ip); e != nil && t.now().Before(e.nextAllowed) {
		return e.nextAllowed.Sub(t.now()), false
	}
	return 0, true
}

// fail records a failed guess for ip.
func (t *joinThrottle) fail(ip string) {
	if ip == "" {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	t.failLocked(ip)
}

// begin atomically checks ip and, if allowed, counts the attempt as a failure
// until forgive refunds it. Counting up front means parallel connections from
// one IP cannot all slip a guess in before the first failure is recorded.
// Denied attempts are not counted, so retry loops do not escalate the delay.
func (t *joinThrottle) begin(ip string) (time.Duration, bool) {
	if ip == "" {
		return 0, true
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if e := t.liveLocked(ip); e != nil && t.now().Before(e.nextAllowed) {
		return e.nextAllowed.Sub(t.now()), false
	}
	t.failLocked(ip)
	return 0, true
}

// forgive refunds one attempt taken by begin (a successful join, or a full room,
// which proves the code was right). It never touches earlier failures.
func (t *joinThrottle) forgive(ip string) {
	if ip == "" {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	e := t.entries[ip]
	if e == nil {
		return
	}
	if e.fails--; e.fails <= 0 {
		delete(t.entries, ip)
		return
	}
	e.nextAllowed = time.Time{}
}

func (t *joinThrottle) sweep() {
	t.mu.Lock()
	defer t.mu.Unlock()
	for ip := range t.entries {
		t.liveLocked(ip)
	}
}

func throttleMessage(wait time.Duration) string {
	if wait >= time.Minute {
		minutes := int((wait + time.Minute - 1) / time.Minute)
		return fmt.Sprintf("Too many wrong codes from this network. Try again in %d minutes.", minutes)
	}
	seconds := int((wait + time.Second - 1) / time.Second)
	if seconds == 1 {
		return "Too many wrong codes. Try again in 1 second."
	}
	return fmt.Sprintf("Too many wrong codes. Try again in %d seconds.", seconds)
}
