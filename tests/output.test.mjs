// Run with `npm test` (builds first). Each case runs in a child process with
// piped stdio, so stdout/stderr are not TTYs, the way they are in CI, Docker
// logs or `node app.js > out.log`.
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist/index.mjs', import.meta.url));
const ESC = '\x1b[';

function run(body, env = {}) {
  const script = `import { createLogger } from ${JSON.stringify(dist)};\n${body}`;
  const clean = { ...process.env };
  for (const k of ['FORCE_COLOR', 'NO_COLOR', 'NODE_DISABLE_COLORS', 'TERM']) delete clean[k];
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...clean, ...env },
    encoding: 'utf8',
  });
  assert.strictEqual(res.status, 0, res.stderr);
  return { stdout: res.stdout, stderr: res.stderr };
}

const allLevels = `
const log = createLogger();
log.debug('d'); log.info('i'); log.success('s'); log.warn('w'); log.error('e');
`;

describe('streams', () => {
  it('writes debug/info/success to stdout and warn/error to stderr', () => {
    const { stdout, stderr } = run(allLevels);
    assert.deepStrictEqual(stdout.trim().split('\n'), ['[DEBUG] d', '[INFO] i', '[SUCCESS] s']);
    assert.deepStrictEqual(stderr.trim().split('\n'), ['[WARN] w', '[ERROR] e']);
  });

  it('routes custom levels by priority, unless they set `stream`', () => {
    const { stdout, stderr } = run(`
const log = createLogger({ levels: {
  http: 'brightBlue',
  audit: { color: 'brightYellow', priority: 3 },
  trace: { color: 'blue', priority: 3, stream: 'stdout' },
  oops: { color: 'red', stream: 'stderr' },
} });
log.http('h'); log.audit('a'); log.trace('t'); log.oops('o');
`);
    assert.deepStrictEqual(stdout.trim().split('\n'), ['[HTTP] h', '[TRACE] t']);
    assert.deepStrictEqual(stderr.trim().split('\n'), ['[AUDIT] a', '[OOPS] o']);
  });
});

describe('colors', () => {
  it('writes no escape codes when output is not a terminal', () => {
    const { stdout, stderr } = run(`
const log = createLogger({ timestamp: true });
log.info('plain'); log.error('plain');
`);
    assert.ok(!stdout.includes(ESC) && !stderr.includes(ESC), JSON.stringify({ stdout, stderr }));
    assert.match(stdout, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} \[INFO\] plain\n$/);
  });

  it('colors when FORCE_COLOR is set, even through a pipe', () => {
    const { stdout, stderr } = run(allLevels, { FORCE_COLOR: '1' });
    assert.ok(stdout.includes(`${ESC}36m[INFO]`));
    assert.ok(stderr.includes(`${ESC}31m[ERROR]`));
  });

  it('treats FORCE_COLOR=0 as off', () => {
    const { stdout } = run(allLevels, { FORCE_COLOR: '0' });
    assert.ok(!stdout.includes(ESC));
  });

  it('honours NO_COLOR and NODE_DISABLE_COLORS', () => {
    for (const env of [{ NO_COLOR: '1' }, { NODE_DISABLE_COLORS: '1' }]) {
      const { stdout, stderr } = run(`
const log = createLogger({ colors: 'auto' });
log.info('x'); log.error('y');
`, env);
      assert.ok(!stdout.includes(ESC) && !stderr.includes(ESC), JSON.stringify(env));
    }
  });

  it('lets an explicit `colors` option win over the environment', () => {
    const on = run(`createLogger({ colors: true }).info('x');`, { NO_COLOR: '1' });
    assert.ok(on.stdout.includes(ESC));
    const off = run(`createLogger({ colors: false }).info('x');`, { FORCE_COLOR: '1' });
    assert.ok(!off.stdout.includes(ESC));
  });
});
