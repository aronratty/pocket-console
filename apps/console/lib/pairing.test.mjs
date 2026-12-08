import test from 'node:test';
import assert from 'node:assert/strict';
import { buildJoinURLs } from './pairing.ts';

const lan = { addresses: [{ ip: '100.118.13.164' }], hostname: 'Aarons-MacBook-Pro-7.local' };

test('console opened as localhost still yields a LAN QR, never localhost', () => {
  const { primary } = buildJoinURLs({ lan, pageHost: 'localhost', roomCode: '123456' });
  assert.equal(primary, 'http://100.118.13.164:3001/?room=123456&auto=1');
});

test('room code and auto=1 are in the query of every link', () => {
  const { primary, alternates } = buildJoinURLs({ lan: { addresses: [{ ip: '192.168.1.5' }, { ip: '10.0.0.9' }], hostname: 'Mac.local' }, pageHost: 'localhost', roomCode: '000042' });
  for (const link of [primary, ...alternates]) {
    const url = new URL(link);
    assert.equal(url.searchParams.get('room'), '000042');
    assert.equal(url.searchParams.get('auto'), '1');
  }
});

test('alternates are the other addresses followed by the .local hostname', () => {
  const { primary, alternates } = buildJoinURLs({ lan: { addresses: [{ ip: '192.168.1.5' }, { ip: '10.0.0.9' }], hostname: 'Mac.local' }, pageHost: 'localhost', roomCode: '123456' });
  assert.equal(primary, 'http://192.168.1.5:3001/?room=123456&auto=1');
  assert.deepEqual(alternates, ['http://10.0.0.9:3001/?room=123456&auto=1', 'http://mac.local:3001/?room=123456&auto=1']);
});

test('configured controller URL wins and has no alternates', () => {
  const result = buildJoinURLs({ configuredURL: 'https://pocket-controller.vercel.app', lan, pageHost: 'localhost', roomCode: '123456' });
  assert.equal(result.primary, 'https://pocket-controller.vercel.app/?room=123456&auto=1');
  assert.deepEqual(result.alternates, []);
});

test('configured URL keeps an existing path and query', () => {
  const { primary } = buildJoinURLs({ configuredURL: 'https://c.example/play?x=1', pageHost: 'c.example', roomCode: '123456' });
  const url = new URL(primary);
  assert.equal(url.pathname, '/play');
  assert.equal(url.searchParams.get('x'), '1');
  assert.equal(url.searchParams.get('room'), '123456');
});

test('IP change: a new lan list yields a new primary', () => {
  const before = buildJoinURLs({ lan, pageHost: 'localhost', roomCode: '123456' }).primary;
  const after = buildJoinURLs({ lan: { addresses: [{ ip: '192.168.0.77' }], hostname: 'Aarons-MacBook-Pro-7.local' }, pageHost: 'localhost', roomCode: '123456' }).primary;
  assert.notEqual(before, after);
  assert.equal(after, 'http://192.168.0.77:3001/?room=123456&auto=1');
});

test('no lan list: a non-loopback page host is used, loopback yields nothing', () => {
  assert.equal(buildJoinURLs({ lan: null, pageHost: '192.168.1.40', roomCode: '123456' }).primary, 'http://192.168.1.40:3001/?room=123456&auto=1');
  assert.equal(buildJoinURLs({ lan: null, pageHost: 'localhost', roomCode: '123456' }).primary, '');
  assert.equal(buildJoinURLs({ lan: null, pageHost: '127.0.0.1', roomCode: '123456' }).primary, '');
  assert.equal(buildJoinURLs({ lan: null, pageHost: '[::1]', roomCode: '123456' }).primary, '');
  assert.equal(buildJoinURLs({ lan: { addresses: [], hostname: '' }, pageHost: 'localhost', roomCode: '123456' }).primary, '');
});

test('with no IP but an mDNS name, the .local link is primary', () => {
  assert.equal(buildJoinURLs({ lan: { addresses: [], hostname: 'Mac.local' }, pageHost: 'localhost', roomCode: '123456' }).primary, 'http://mac.local:3001/?room=123456&auto=1');
});

test('an IPv6 page host is bracketed', () => {
  assert.equal(buildJoinURLs({ lan: null, pageHost: '[fd00::5]', roomCode: '123456' }).primary, 'http://[fd00::5]:3001/?room=123456&auto=1');
});

test('no room code yet yields nothing', () => {
  assert.deepEqual(buildJoinURLs({ lan, pageHost: 'localhost', roomCode: '' }), { primary: '', alternates: [] });
});

test('an unparseable configured URL yields nothing instead of throwing', () => {
  assert.equal(buildJoinURLs({ configuredURL: 'not a url', lan, pageHost: 'localhost', roomCode: '123456' }).primary, '');
});

test('an https page with no configured controller URL never guesses :3001 (forgotten production setting)', () => {
  assert.equal(buildJoinURLs({ lan: null, pageHost: 'pocket-console.vercel.app', secure: true, roomCode: '123456' }).primary, '');
  assert.deepEqual(buildJoinURLs({ lan, pageHost: 'pocket-console.vercel.app', secure: true, roomCode: '123456' }), { primary: '', alternates: [] });
  // The configured URL still works on a secure page.
  assert.equal(buildJoinURLs({ configuredURL: 'https://c.example', pageHost: 'x.example', secure: true, roomCode: '123456' }).primary, 'https://c.example/?room=123456&auto=1');
});
