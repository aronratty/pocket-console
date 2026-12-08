import test from 'node:test';
import assert from 'node:assert/strict';
import { describeUnreachable, createReachabilityTracker } from '../src/reachability.ts';

const text = advice => `${advice.title}\n${advice.steps.join('\n')}`;

test('development advice for the controller names Wi-Fi, port 8080 firewall and the link', () => {
  const advice = describeUnreachable({ app: 'controller', wsUrl: 'ws://192.168.1.5:8080/ws', production: false });
  const all = text(advice);
  assert.match(all, /same Wi-?Fi/i);
  assert.match(all, /8080/);
  assert.match(all, /firewall/i);
  assert.match(all, /link|QR/i);
  assert.equal(advice.host, '192.168.1.5:8080');
  assert.ok(advice.title.length > 0 && advice.steps.length >= 3);
});

test('development advice for the console tells the user to check the relay is running', () => {
  const all = text(describeUnreachable({ app: 'console', wsUrl: 'ws://localhost:8080/ws', production: false }));
  assert.match(all, /pnpm dev/);
  assert.match(all, /8080/);
});

test('production advice points at /healthz and ALLOWED_ORIGINS with the relay host', () => {
  const advice = describeUnreachable({ app: 'controller', wsUrl: 'wss://pocket-relay.fly.dev/ws', production: true });
  const all = text(advice);
  assert.match(all, /https:\/\/pocket-relay\.fly\.dev\/healthz/);
  assert.match(all, /ALLOWED_ORIGINS/);
  assert.doesNotMatch(all, /firewall/i);
  assert.equal(advice.host, 'pocket-relay.fly.dev');
});

test('an unparseable relay URL does not throw', () => {
  const advice = describeUnreachable({ app: 'console', wsUrl: 'not a url', production: false });
  assert.equal(advice.host, '');
  assert.ok(advice.steps.length >= 3);
});

test('tracker: a single fresh failure does not warn yet', () => {
  const tracker = createReachabilityTracker();
  assert.equal(tracker.failure(1_000), false);
});

test('tracker: three consecutive failures warn', () => {
  const tracker = createReachabilityTracker();
  assert.equal(tracker.failure(0), false);
  assert.equal(tracker.failure(500), false);
  assert.equal(tracker.failure(1_500), true);
});

test('tracker: two failures warn once 10 seconds have passed since the first', () => {
  const early = createReachabilityTracker();
  assert.equal(early.failure(0), false);
  assert.equal(early.failure(9_999), false);
  const late = createReachabilityTracker();
  assert.equal(late.failure(0), false);
  assert.equal(late.failure(10_000), true);
});

test('tracker: success clears the warning and the count (relay comes back)', () => {
  const tracker = createReachabilityTracker();
  tracker.failure(0); tracker.failure(100); assert.equal(tracker.failure(200), true);
  assert.equal(tracker.success(), false);
  assert.equal(tracker.failure(20_000), false, 'counting restarts after a success, and so does the 10 s clock');
  assert.equal(tracker.failure(20_100), false);
  assert.equal(tracker.failure(30_100), true, '10.1 s after the first failure since the success');
});
