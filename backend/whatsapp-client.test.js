import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, writeFile, readFile, readdir, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pkg from './whatsapp-client.js';

const frame = (url = 'https://web.whatsapp.com/', parent = null) => ({
  url: () => url, parentFrame: () => parent
});

test('archives rejected credentials without touching the delivery ledger and creates a fresh profile', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'airlert-rejected-session-'));
  try {
    const auth = new pkg.LocalAuth({ dataPath: directory });
    const client = { options: { puppeteer: {} } };
    auth.setup(client);
    await auth.beforeBrowserInitialized();
    await writeFile(join(auth.userDataDir, 'test-credential'), 'fixture');
    await writeFile(join(directory, 'offer-deliveries.json'), '{"delivered":true}');
    await auth.archiveRejectedSession();
    await assert.rejects(stat(auth.userDataDir), { code: 'ENOENT' });
    const [entry] = await readdir(join(directory, 'rejected'));
    const archive = join(directory, 'rejected', entry);
    assert.equal((await stat(archive)).mode & 0o777, 0o700);
    assert.equal(await readFile(join(archive, 'profile', 'test-credential'), 'utf8'), 'fixture');
    assert.equal(await readFile(join(directory, 'offer-deliveries.json'), 'utf8'), '{"delivered":true}');
    await auth.archiveRejectedSession(); // A missing profile is safe on retry.
    assert.deepEqual(await readdir(join(directory, 'rejected')), [entry]);
    await auth.beforeBrowserInitialized();
    assert.deepEqual(await readdir(auth.userDataDir), []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('closes restored WhatsApp tabs while preserving the page controlled by the bot', async () => {
  const closed = [];
  const tab = (name, url, isClosed = false) => ({
    url: () => url, isClosed: () => isClosed,
    close: async () => { closed.push(name); }
  });
  const controlled = tab('bot', 'https://web.whatsapp.com/');
  const pages = [
    controlled,
    tab('restored', 'https://web.whatsapp.com/?post_logout=1'),
    tab('other', 'https://example.com/'),
    tab('blank', 'about:blank'),
    tab('closed', 'https://web.whatsapp.com/', true),
    tab('invalid', 'not a URL')
  ];
  const auth = new pkg.LocalAuth();
  auth.setup({ pupPage: controlled, pupBrowser: { pages: async () => pages } });
  await auth.afterBrowserInitialized();
  assert.deepEqual(closed, ['restored']);
});

test('preserves the selected blank tab before WhatsApp navigation', async () => {
  let closed = false;
  const page = { url: () => 'about:blank', close: async () => { closed = true; } };
  const auth = new pkg.LocalAuth();
  auth.setup({ pupPage: page, pupBrowser: { pages: async () => [page] } });
  await auth.afterBrowserInitialized();
  assert.equal(closed, false);
});
function setup() {
  const client = new pkg.Client();
  const page = new EventEmitter();
  page.evaluate = async () => false;
  client.pupPage = page;
  let injections = 0;
  client.inject = async () => { injections++; };
  return { client, page, injections: () => injections };
}

test('ignores child frames, stale pages and pages already injected', async () => {
  const s = setup();
  await s.client.handleNavigation(s.page, frame('about:blank', {}));
  await s.client.handleNavigation({}, frame());
  s.page.evaluate = async () => true;
  await s.client.handleNavigation(s.page, frame());
  assert.equal(s.injections(), 0);
  s.page.evaluate = async () => false;
  await s.client.handleNavigation(s.page, frame());
  assert.equal(s.injections(), 1);
});

test('logout during service shutdown does not delete auth or evaluate a closing page', async () => {
  const { client, page } = setup();
  let closes = 0;
  client.pupBrowser = { isConnected: () => true, close: async () => { closes++; } };
  client.authStrategy.logout = async () => assert.fail('auth cleanup raced shutdown');
  page.evaluate = async () => assert.fail('closing page accessed');
  let shutdown;
  client.on('disconnected', () => { shutdown = client.destroy(); });
  await client.handleNavigation(page, frame('https://web.whatsapp.com/?post_logout=1'));
  await shutdown;
  assert.equal(client.closing, true);
  assert.equal(closes, 1);
});

test('shutdown while navigation evaluate is pending prevents reinjection', async () => {
  const s = setup();
  let finish;
  s.page.evaluate = () => new Promise(resolve => { finish = resolve; });
  const navigation = s.client.handleNavigation(s.page, frame());
  await s.client.destroy();
  finish(false);
  await navigation;
  assert.equal(s.injections(), 0);
});

test('navigation callback contains failures and reports active errors', async () => {
  const { client, page } = setup();
  const error = new Error('evaluation failed');
  page.evaluate = async () => { throw error; };
  const errors = [];
  client.on('error', value => errors.push(value));
  client._registerFramenavigatedHandler();
  client._registerFramenavigatedHandler();
  assert.equal(page.listenerCount('framenavigated'), 1);
  page.emit('framenavigated', frame());
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(errors, [error]);
  client.closing = true;
  page.emit('framenavigated', frame());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(errors.length, 1);
});
