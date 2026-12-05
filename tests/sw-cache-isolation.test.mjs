import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';

test('activation deletes only obsolete keyboard caches on the shared origin', async () => {
  const keys = new Set(['mmwk-v0', 'mmwk-v1', 'mmwk-legacy', 'gabor-pattern-puzzle-v2', 'mu-chordbot-v1', 'wafu-clock-compat-v2', 'kinotch-hub-preview-v2', 'other-app']);
  const handlers = new Map();
  let claimed = false;
  runInNewContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), {
    self: {
      addEventListener: (type, handler) => handlers.set(type, handler),
      clients: {claim: async () => { claimed = true; }},
    },
    caches: {keys: async () => [...keys], delete: async (key) => keys.delete(key)},
  });
  let completion;
  handlers.get('activate')({waitUntil: (promise) => { completion = promise; }});
  await completion;
  assert.equal(claimed, true);
  assert.deepEqual([...keys], ['mmwk-v1', 'gabor-pattern-puzzle-v2', 'mu-chordbot-v1', 'wafu-clock-compat-v2', 'kinotch-hub-preview-v2', 'other-app']);
});

test('fetch stays within the app scope and current cache generation', async () => {
  const scope = 'https://demo.github.io/microtone-piano/';
  const asset = scope + 'assets/main.js';
  const handlers = new Map();
  const own = new Map([[asset, 'OWN'], ['./', 'SHELL']]);
  const foreign = new Map([[asset, 'FOREIGN'], ['./', 'FOREIGN-SHELL']]);
  const calls = [];
  let offline = false;
  const caches = {
    async match(key, options) {
      const url = typeof key === 'string' ? key : key.url;
      calls.push(['match', url, options?.cacheName]);
      const value = options?.cacheName === 'mmwk-v1' ? own.get(url) : foreign.get(url) ?? own.get(url);
      return value === undefined ? undefined : new Response(value);
    },
    async open(name) {
      return {async put(key) { calls.push(['put', name, key.url ?? key]); }};
    },
  };
  runInNewContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), {
    self: {registration: {scope}, location: {origin: 'https://demo.github.io'},
      addEventListener: (type, handler) => handlers.set(type, handler)},
    URL, Response, caches,
    fetch: async (request) => {
      calls.push(['fetch', request.url]);
      if (offline) throw Error('offline');
      return new Response('NETWORK');
    },
  });
  function load(url, mode = 'cors', method = 'GET') {
    let pending;
    handlers.get('fetch')({request: {url, mode, method}, respondWith: value => { pending = value; }});
    return pending;
  }
  assert.equal(load('https://demo.github.io/other/assets/main.js'), undefined);
  assert.equal(load('https://demo.github.io/microtone-piano-other/a.js'), undefined);
  assert.equal(load('https://foreign.example/a.js'), undefined);
  assert.equal(load(asset, 'cors', 'POST'), undefined);
  assert.deepEqual(calls, []);
  assert.equal(await (await load(asset)).text(), 'OWN');
  assert.deepEqual(calls, [['match', asset, 'mmwk-v1']]);
  offline = true;
  assert.equal(await (await load(scope, 'navigate')).text(), 'SHELL');
  assert.deepEqual(calls.slice(-2), [['fetch', scope], ['match', './', 'mmwk-v1']]);
  own.delete(asset);
  await assert.rejects(load(asset), /offline/);
  offline = false;
  assert.equal(await (await load(asset)).text(), 'NETWORK');
  assert.ok(calls.some(call => call[0] === 'put' && call[1] === 'mmwk-v1' && call[2] === asset));
});
