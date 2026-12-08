package main

import (
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

type fakeClock struct{ t time.Time }

func (f *fakeClock) now() time.Time          { return f.t }
func (f *fakeClock) advance(d time.Duration) { f.t = f.t.Add(d) }
func newFakeClock() *fakeClock               { return &fakeClock{t: time.Unix(1_700_000_000, 0)} }

func TestThrottleBackoffSequence(t *testing.T) {
	clock := newFakeClock()
	th := newJoinThrottle(clock.now)
	if _, ok := th.check("1.1.1.1"); !ok {
		t.Fatal("fresh IP must be allowed")
	}
	for i, want := range []time.Duration{time.Second, 2 * time.Second, 4 * time.Second, 8 * time.Second} {
		th.fail("1.1.1.1")
		wait, ok := th.check("1.1.1.1")
		if ok || wait != want {
			t.Fatalf("after failure %d: ok=%v wait=%v want %v", i+1, ok, wait, want)
		}
		clock.advance(want - time.Nanosecond)
		if _, ok := th.check("1.1.1.1"); ok {
			t.Fatalf("allowed %v early after failure %d", time.Nanosecond, i+1)
		}
		clock.advance(time.Nanosecond)
		if _, ok := th.check("1.1.1.1"); !ok {
			t.Fatalf("still blocked at exactly the deadline after failure %d", i+1)
		}
	}
}

func TestThrottleDelayIsCapped(t *testing.T) {
	clock := newFakeClock()
	th := newJoinThrottle(clock.now)
	for i := 0; i < 8; i++ {
		th.fail("1.1.1.1")
		clock.advance(time.Minute / 4)
	}
	th.fail("1.1.1.1") // ninth failure: 2^8 s would be 256 s without the cap
	if wait, _ := th.check("1.1.1.1"); wait != 30*time.Second {
		t.Fatalf("wait = %v, want the 30s cap", wait)
	}
}

func TestThrottleBlocksAfterTenFailures(t *testing.T) {
	clock := newFakeClock()
	th := newJoinThrottle(clock.now)
	for i := 0; i < 10; i++ {
		th.fail("1.1.1.1")
	}
	if wait, ok := th.check("1.1.1.1"); ok || wait != 15*time.Minute {
		t.Fatalf("ok=%v wait=%v, want blocked for 15m", ok, wait)
	}
}

func TestThrottleIsPerIP(t *testing.T) {
	th := newJoinThrottle(newFakeClock().now)
	for i := 0; i < 10; i++ {
		th.fail("1.1.1.1")
	}
	if _, ok := th.check("2.2.2.2"); !ok {
		t.Fatal("another IP must not be throttled")
	}
}

func TestThrottleEntriesExpire(t *testing.T) {
	clock := newFakeClock()
	th := newJoinThrottle(clock.now)
	for i := 0; i < 10; i++ {
		th.fail("1.1.1.1")
	}
	clock.advance(15*time.Minute - time.Second)
	if _, ok := th.check("1.1.1.1"); ok {
		t.Fatal("block must last the full 15 minutes")
	}
	clock.advance(time.Second)
	if _, ok := th.check("1.1.1.1"); !ok {
		t.Fatal("allowed again once 15 minutes have passed")
	}
	th.fail("2.2.2.2")
	clock.advance(16 * time.Minute)
	th.sweep()
	if len(th.entries) != 0 {
		t.Fatalf("sweep left %d entries", len(th.entries))
	}
}

func TestThrottleEmptyIPIsNeverThrottled(t *testing.T) {
	th := newJoinThrottle(newFakeClock().now)
	for i := 0; i < 20; i++ {
		th.fail("")
	}
	if _, ok := th.check(""); !ok {
		t.Fatal("empty IP (unit tests, unknown peers) must not be throttled")
	}
}

func clientFromIP(t *testing.T, ip string) *Client {
	c := testClient(t)
	c.ip = ip
	return c
}

func TestJoinWrongCodeIsThrottled(t *testing.T) {
	clock := newFakeClock()
	m := newRoomManager(clock.now)
	_, code := testRoom(t, m)
	if err := m.join(clientFromIP(t, "1.2.3.4"), "999999", ""); err == nil || err.Code != "ROOM_NOT_FOUND" {
		t.Fatalf("first wrong code: %v", err)
	}
	err := m.join(clientFromIP(t, "1.2.3.4"), "999998", "")
	if err == nil || err.Code != "TOO_MANY_ATTEMPTS" || !strings.Contains(err.Message, "1 second") {
		t.Fatalf("immediate retry: %v", err)
	}
	// Even the correct code is refused while the delay runs; a different IP is untouched.
	if err := m.join(clientFromIP(t, "1.2.3.4"), code, ""); err == nil || err.Code != "TOO_MANY_ATTEMPTS" {
		t.Fatalf("correct code during delay: %v", err)
	}
	if err := m.join(clientFromIP(t, "5.6.7.8"), code, ""); err != nil {
		t.Fatalf("other IP: %v", err)
	}
}

func TestInvalidTokenIsThrottled(t *testing.T) {
	m := newRoomManager(newFakeClock().now)
	_, code := testRoom(t, m)
	c, _ := testJoin(t, m, code)
	m.disconnect(c)
	if err := m.join(clientFromIP(t, "1.2.3.4"), code, strings.Repeat("x", 43)); err == nil || err.Code != "INVALID_TOKEN" {
		t.Fatalf("forged token: %v", err)
	}
	if err := m.join(clientFromIP(t, "1.2.3.4"), code, strings.Repeat("y", 43)); err == nil || err.Code != "TOO_MANY_ATTEMPTS" {
		t.Fatalf("second forged token: %v", err)
	}
}

func TestSuccessfulJoinDoesNotResetFailures(t *testing.T) {
	clock := newFakeClock()
	m := newRoomManager(clock.now)
	_, code := testRoom(t, m)
	m.join(clientFromIP(t, "1.2.3.4"), "999999", "") // failure 1: 1s delay
	clock.advance(time.Second)
	if err := m.join(clientFromIP(t, "1.2.3.4"), code, ""); err != nil {
		t.Fatalf("valid join after the delay: %v", err)
	}
	m.join(clientFromIP(t, "1.2.3.4"), "999999", "") // failure 2 must delay 2s, not 1s
	if wait, ok := m.throttle.check("1.2.3.4"); ok || wait != 2*time.Second {
		t.Fatalf("ok=%v wait=%v: a success must not clear the failure count", ok, wait)
	}
}

func TestRoomFullIsNotAFailedGuess(t *testing.T) {
	m := newRoomManager(newFakeClock().now)
	_, code := testRoom(t, m)
	for i := 0; i < maxControllers; i++ {
		testJoin(t, m, code)
	}
	if err := m.join(clientFromIP(t, "1.2.3.4"), code, ""); err == nil || err.Code != "ROOM_FULL" {
		t.Fatalf("fifth player: %v", err)
	}
	if _, ok := m.throttle.check("1.2.3.4"); !ok {
		t.Fatal("a full room means the code was right; do not throttle")
	}
}

func TestThrottleBeginSerializesParallelGuesses(t *testing.T) {
	th := newJoinThrottle(newFakeClock().now)
	var wg sync.WaitGroup
	var allowed atomic.Int32
	for i := 0; i < 50; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, ok := th.begin("1.1.1.1"); ok {
				allowed.Add(1)
			}
		}()
	}
	wg.Wait()
	if allowed.Load() != 1 {
		t.Fatalf("%d parallel attempts allowed, want exactly 1", allowed.Load())
	}
}

func TestThrottleForgiveRefundsOneAttempt(t *testing.T) {
	th := newJoinThrottle(newFakeClock().now)
	if _, ok := th.begin("1.1.1.1"); !ok {
		t.Fatal("first attempt allowed")
	}
	th.forgive("1.1.1.1")
	if _, ok := th.check("1.1.1.1"); !ok {
		t.Fatal("a refunded attempt leaves no delay")
	}
	if len(th.entries) != 0 {
		t.Fatal("a fully refunded entry is dropped")
	}
	th.forgive("9.9.9.9") // unknown IP is a no-op
}

func TestThrottleDeniedAttemptsDoNotEscalate(t *testing.T) {
	th := newJoinThrottle(newFakeClock().now)
	th.begin("1.1.1.1")
	for i := 0; i < 50; i++ {
		th.begin("1.1.1.1")
	}
	if wait, _ := th.check("1.1.1.1"); wait != time.Second {
		t.Fatalf("wait = %v: denied attempts must not count as failures", wait)
	}
}
