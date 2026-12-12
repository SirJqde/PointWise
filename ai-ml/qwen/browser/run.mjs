import { spawn, execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import { mkdir, open, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { extname, join, resolve, sep } from 'node:path';
import { freemem } from 'node:os';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';

const root = fileURLToPath(new URL('../../.cache/qwen/', import.meta.url));
const buildArg = process.argv.indexOf('--build');
const buildPath = buildArg === -1 ? undefined : process.argv[buildArg + 1];
if (buildArg !== -1 && (!buildPath || buildPath.startsWith('--'))) throw new Error('--build needs an unpacked extension path');
const model = buildPath ? resolve(buildPath) : join(root, 'browser');
const chrome = resolve(process.argv[2] ?? join(root, '../chromium/chrome.exe'));
const loopback = process.argv.includes('--loopback');
const devtools = process.argv.includes('--install');
const capability = process.argv.includes('--capability');
const jspi = process.argv.includes('--jspi');
const repacked = jspi || process.argv.includes('--external');
const dir = join(root, 'measurements', new Date().toISOString().replace(/[:.]/g, '-'));
await mkdir(dir, { recursive: true });
console.log(dir);
const log = await open(join(dir, 'probe.jsonl'), 'w');
const stderr = await open(join(dir, 'chrome.log'), 'w');
const loaded = await (await fetch('http://127.0.0.1:1234/api/v1/models')).json();
if (!capability && loaded.models.some(model => model.loaded_instances.length)) throw new Error('Unload all LM Studio instances before the measurement');
const manifest = JSON.parse(await readFile(join(model, 'manifest.json'), 'utf8'));
const id = createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest('hex').slice(0, 32)
  .replace(/./g, digit => String.fromCharCode(97 + parseInt(digit, 16)));
const samples = [];
let browser, baseline, physicalBaseline, latest, phase = 'before-browser', reason, firstSample, finish;
let outputFailure = false;
const initialized = new Promise(resolve => { firstSample = resolve; });
const completed = new Promise(resolve => { finish = resolve; });
const memoryCounters = join(fileURLToPath(new URL('../../export/diagnostics/', import.meta.url)), 'process-memory.ps1');
const emit = event => log.appendFile(JSON.stringify(event) + '\n');
let queue = Promise.resolve();
let closing = false;
const record = event => { if (!closing) queue = queue.then(() => emit(event)); };
function stop(value) {
  if (reason) return;
  reason = value;
  record({ timestamp: Date.now(), kind: 'outcome', reason });
  finish();
}
function handle(event) {
  phase = event.stage;
  if (phase === 'browser-idle') {
    baseline = latest;
    physicalBaseline = freemem();
    record({ kind: 'physical-baseline', available: physicalBaseline, timestamp: Date.now() });
    if (!capability && baseline.available < 4 * 2 ** 30) stop('Available RAM dropped below 4 GiB at browser baseline');
  }
  record({ kind: 'browser', ...event, memory: latest });
  console.log(phase, event.id ?? event.error ?? '', event.ms ?? '');
  if (phase === 'generation' && (event.minimalPassed === false || event.checks?.schema === false)) outputFailure = true;
  if (phase === 'done' || phase === 'error') stop(event.error ?? (outputFailure ? 'Output checks failed' : 'done'));
}
const pdh = spawn('typeperf.exe', ['\\Memory\\Available Bytes', '\\Memory\\Committed Bytes', '\\Memory\\Commit Limit', '-si', '1'],
  { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
pdh.on('error', error => stop(error.message));
pdh.on('exit', code => stop(`Windows memory sampler exited (${code})`));
createInterface({ input: pdh.stdout }).on('line', line => {
  const fields = [...line.matchAll(/"([^"]*)"/g)].map(match => match[1]);
  if (fields.length !== 4 || !Number.isFinite(Number(fields[1]))) return;
  const [, available, commit, limit] = fields;
  latest = { kind: 'memory', timestamp: Date.now(), phase, available: Number(available), commit: Number(commit), limit: Number(limit) };
  if (baseline) {
    latest.physicalDelta = baseline.available - latest.available;
    latest.commitDelta = latest.commit - baseline.commit;
  }
  record(latest);
  samples.push(latest);
  if (samples.length >= 2) firstSample();
  if (browser && latest.limit - latest.commit < 2.5 * 2 ** 30) stop('Commit headroom below 2.5 GiB');
  if (!capability && baseline && latest.physicalDelta > 3e9) stop('System physical delta exceeded 3 GB');
});
let timer, processTimer, physicalTimer, server, reading = false, processCounterFailed = false;
try {
  timer = setTimeout(() => stop('Windows memory counters did not start'), 8000);
  await Promise.race([initialized, completed]);
  clearTimeout(timer);
  if (reason) throw new Error(reason);
  if (!capability && (latest.available < 4 * 2 ** 30 || latest.limit - latest.commit < 8 * 2 ** 30)) {
    const message = 'Insufficient headroom before launch: ' + JSON.stringify(latest);
    stop(message);
    throw new Error(message);
  }
  let url = `chrome-extension://${id}/probe.html`;
  if (loopback) {
    // Serve the identical staged assets over loopback to test installed Chrome with its sandbox enabled.
    server = createServer(async (request, response) => {
      try {
        const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
        if (pathname === '/event' && request.method === 'POST') {
          let body = '';
          for await (const chunk of request) {
            body += chunk;
            if (body.length > 40000) throw new Error('Oversized event');
          }
          handle(JSON.parse(body));
          response.writeHead(reason && reason !== 'done' ? 503 : 204).end();
          return;
        }
        record({ kind: 'asset', pathname });
        const asset = resolve(model, '.' + decodeURIComponent(pathname));
        if (!asset.startsWith(model + sep) || !['GET', 'HEAD'].includes(request.method)) throw new Error('Invalid asset');
        const { size } = await stat(asset);
        const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript',
          '.wasm': 'application/wasm', '.json': 'application/json' };
        response.writeHead(200, { 'Content-Length': size, 'Content-Type': types[extname(asset)] ?? 'application/octet-stream',
          'Cache-Control': 'no-store', 'Content-Security-Policy': manifest.content_security_policy.extension_pages });
        if (request.method === 'HEAD') response.end();
        else createReadStream(asset).on('error', () => response.destroy()).pipe(response);
      } catch { response.writeHead(404).end(); }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${server.address().port}/probe.html`;
  }
  const args = new URLSearchParams();
  if (capability) args.set('capability', '1');
  if (repacked) args.set('external', '1');
  if (jspi) args.set('jspi', '1');
  if (process.argv.includes('--sharded')) args.set('sharded', '1');
  if (process.argv.includes('--matmul')) args.set('matmul', '1');
  if (process.argv.includes('--minimal')) args.set('minimal', '1');
  if (process.argv.includes('--cpu-kv')) args.set('cpu-kv', '1');
  if (process.argv.includes('--loader-fixture')) args.set('loader-fixture', '1');
  if (process.argv.includes('--async-logits')) args.set('async-logits', '1');
  if (process.argv.includes('--trace-decoder')) args.set('trace-decoder', '1');
  if (process.argv.includes('--stable-norm')) args.set('stable-norm', '1');
  if (process.argv.includes('--repeat-long')) args.set('repeat-long', '1');
  if (args.size) url += '?' + args;
  record({ kind: 'transport', mode: loopback ? 'loopback-static-files' : 'mv3-extension', repacked, jspi });
  browser = spawn(chrome, ['--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-background-timer-throttling',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--enable-logging=stderr', '--user-data-dir=' + join(dir, 'profile'),
    ...(devtools ? ['--remote-debugging-pipe', '--enable-unsafe-extension-debugging']
      : loopback ? ['--disable-extensions'] : ['--disable-extensions-except=' + model, '--load-extension=' + model]),
    devtools ? 'about:blank' : url],
  { windowsHide: true, stdio: devtools ? ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] : ['ignore', 'ignore', 'pipe'] });
  browser.on('error', error => stop(error.message));
  physicalTimer = setInterval(() => {
    if (physicalBaseline === undefined || reason) return;
    const available = freemem();
    const physicalDelta = physicalBaseline - available;
    record({ kind: 'physical', timestamp: Date.now(), phase, available, physicalDelta });
    if (!capability && physicalDelta > 3e9) stop('Fast system physical sample exceeded 3 GB');
  }, 100);
  browser.on('exit', code => stop(`Chrome exited (${code})`));
  createInterface({ input: browser.stderr }).on('line', line => {
    if (!closing) queue = queue.then(() => stderr.appendFile(line + '\n'));
    const match = line.match(/POINTWISE_QWEN (\{.*\})", source: chrome-extension:/);
    if (match) handle(JSON.parse(match[1]));
  });
  processTimer = setInterval(() => {
    if (reading || processCounterFailed) return;
    reading = true;
    const sampledPhase = phase;
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', memoryCounters, '-BrowserId', String(browser.pid)],
      { windowsHide: true, timeout: 8000 }, (error, stdout) => {
        reading = false;
        if (reason) return;
        if (error) { processCounterFailed = true; record({ kind: 'counter-error', error: error.message }); return; }
        record({ kind: 'process-memory', phase: sampledPhase, ...JSON.parse(stdout) });
      });
  }, 2000);
  if (devtools) {
    const pipe = browser.stdio[4];
    let pending = '';
    let requestId = 0;
    const requests = new Map();
    pipe.setEncoding('utf8');
    pipe.on('data', data => {
      pending += data;
      const messages = pending.split('\0');
      pending = messages.pop();
      for (const message of messages) {
        const result = JSON.parse(message);
        requests.get(result.id)?.(result);
      }
    });
    const command = (method, params) => new Promise((resolve, reject) => {
      const id = ++requestId;
      const deadline = setTimeout(() => { requests.delete(id); reject(new Error(method + ' timed out')); }, 15000);
      requests.set(id, reply => {
        requests.delete(id);
        clearTimeout(deadline);
        if (reply.error) reject(new Error(method + ': ' + reply.error.message));
        else resolve(reply.result);
      });
      browser.stdio[3].write(JSON.stringify({ id, method, params }) + '\0');
    });
    try {
      const extension = await command('Extensions.loadUnpacked', { path: model });
      await command('Target.createTarget', { url: url.replace(id, extension.id) });
      record({ kind: 'extension-installed' });
    } catch (error) { stop(error.message); }
  }
  timer = setTimeout(() => stop('Browser probe exceeded eight minutes'), 480000);
  await completed;
  if (reason !== 'done') process.exitCode = 1;
} finally {
  clearTimeout(timer);
  clearInterval(processTimer);
  clearInterval(physicalTimer);
  closing = true;
  if (browser?.pid) await new Promise(resolve => execFile('taskkill.exe', ['/PID', String(browser.pid), '/T', '/F'], { windowsHide: true }, resolve));
  server?.close();
  pdh.kill();
  await queue;
  await log.close();
  await stderr.close();
}


