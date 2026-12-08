// Runs one Go program inside the browser's sandbox. It can print, and read the
// given input. It has only the files it is given, and no network.
importScripts("go/wasm_exec.js", "goruntime.js");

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
  try {
    result = await runGo(data, write);
  } catch (err) {
    result = { exitCode: 2, crash: String(err?.message ?? err) };
  }
  clearInterval(timer);
  flush();
  post({ done: true, ...result });
};
