// The compiler worker of the public website. It downloads the Go toolchain
// once, keeps it in the browser's cache, and builds one program at a time.
importScripts("go/wasm_exec.js", "toolchain.js");

let toolchain = null;
let queue = Promise.resolve();

async function cached(cache, path) {
  let res = cache && (await cache.match(path));
  if (!res) {
    res = await fetch(path);
    if (!res.ok) throw new Error(`Could not download ${path} (${res.status}). Check your internet connection.`);
    if (cache) await cache.put(path, res.clone()).catch(() => {});
  }
  return res;
}

const unzip = async (res) => new Uint8Array(await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());

async function start() {
  const res = await fetch("go/toolchain.json", { cache: "no-cache" });
  if (!res.ok) throw new Error("Could not download the Go toolchain. Check your internet connection.");
  const { version, deps } = await res.json();
  // One cache for each version of the site's toolchain. Older ones are removed.
  const name = "learn-go-" + version;
  let cache = null;
  try {
    for (const old of await caches.keys()) if (old.startsWith("learn-go-") && old !== name) await caches.delete(old);
    cache = await caches.open(name);
  } catch {
    // Without a cache, the browser downloads the files again next time.
  }
  return new GoToolchain.Toolchain({
    version, deps,
    load: async (tool) => {
      const path = `go/${tool}.wasm.gz`;
      const first = !(cache && (await cache.match(path)));
      if (first && tool === "compile") postMessage({ notice: "Downloading the Go compiler, about 15 MB. This happens only once." });
      try {
        return await WebAssembly.compile(await unzip(await cached(cache, path)));
      } finally {
        if (first && tool === "compile") postMessage({ notice: "" });
      }
    },
    pkg: async (path) => unzip(await cached(cache, `go/pkg/${path}.a.gz`)),
  });
}

onmessage = ({ data }) => {
  // The tools share one file system, so builds take turns.
  queue = queue.then(async () => {
    try {
      toolchain ??= start();
      const t = await toolchain;
      const r = data.op === "format" ? await t.format(data.code) : await t.build(data.code, data.options);
      postMessage({ id: data.id, ...r }, r.wasm ? [r.wasm.buffer] : []);
    } catch (err) {
      if (toolchain && !(await toolchain.catch(() => null))) toolchain = null;
      postMessage({ id: data.id, error: err.message || String(err) });
    }
  });
};
