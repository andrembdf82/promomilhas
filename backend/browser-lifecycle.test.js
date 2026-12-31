import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Opt in: uses a local, isolated Chromium profile, never the WhatsApp session.
test('SIGTERM allows Chromium to persist a clean profile', {
  skip: process.env.RUN_BROWSER_TESTS !== '1', timeout: 45000
}, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'airlert-shutdown-test-'));
  const child = fork(new URL('./test-fixtures/browser-shutdown-child.js', import.meta.url),
    [directory], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  try {
    const ready = once(child, 'message');
    const exited = once(child, 'exit');
    const result = await Promise.race([
      ready.then(([message]) => message),
      exited.then(() => { throw new Error('Browser exited before ready'); })
    ]);
    assert.equal(result, 'ready');
    child.kill('SIGTERM');
    const [code] = await exited;
    assert.equal(code, 0);
    const preferences = JSON.parse(await readFile(join(directory, 'Default', 'Preferences'), 'utf8'));
    assert.equal(preferences.profile.exit_type, 'Normal');
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await rm(directory, { recursive: true, force: true });
  }
});
