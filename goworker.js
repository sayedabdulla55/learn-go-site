// Runs one Go program inside the browser's sandbox. It can print, read the
// given input, and read and write files in memory. It has no network.
importScripts("go/wasm_exec.js", "memfs.js", "goruntime.js");

// The server also forbids connections from this worker. Without fetch, Go's
// network packages use a pretend network inside the program.
for (const name of ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts", "indexedDB", "caches"]) {
  Object.defineProperty(globalThis, name, { value: undefined, configurable: false, writable: false });
}

const CHUNK = 16 * 1024;
const MAX = 1024 * 1024;
const post = postMessage.bind(globalThis);
let waiting = { 1: [], 2: [] };
let size = 0;
let total = 0;
let last = 0;

// Output is sent in larger pieces, because a program may print a million times.
function flush() {
  for (const fd of [1, 2]) {
    if (!waiting[fd].length) continue;
    const all = new Uint8Array(waiting[fd].reduce((n, b) => n + b.length, 0));
    let at = 0;
    for (const b of waiting[fd]) {
      all.set(b, at);
      at += b.length;
    }
    post({ fd, bytes: all });
  }
  waiting = { 1: [], 2: [] };
  size = 0;
  last = performance.now();
}

// While stepping, the program also reports each line it runs. Reports and
// output stay in one list, so the page knows what was printed at each step.
const MARK = [0, 83, 84, 69, 80]; // "\0STEP"
let log = null;
let logged = 0;

function writeLog(fd, bytes) {
  const step = fd === 2 && MARK.every((b, i) => bytes[i] === b);
  log.push(step ? { step: bytes.subarray(MARK.length) } : { fd, bytes });
  logged += bytes.length;
  if (!step && (total += bytes.length) > MAX) post({ flood: true });
  if (logged < 1 << 20 && performance.now() - last < 200) return;
  post({ log });
  log = [];
  logged = 0;
  last = performance.now();
}

function write(fd, bytes) {
  waiting[fd === 2 ? 2 : 1].push(bytes);
  size += bytes.length;
  total += bytes.length;
  if (size >= CHUNK || performance.now() - last > 50) flush();
  if (total > MAX) post({ flood: true });
}

onmessage = async ({ data }) => {
  const timer = setInterval(flush, 50);
  let result;
  if (data.steps) log = [];
  try {
    result = await runGo(data, log ? writeLog : write);
  } catch (err) {
    result = { exitCode: 2, crash: String(err?.message ?? err) };
  }
  clearInterval(timer);
  flush();
  if (log) post({ log });
  post({ done: true, ...result });
};
