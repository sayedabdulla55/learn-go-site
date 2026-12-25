// The small piece of "operating system" a Go program sees: output, input, and
// files in memory. A plain script, so both the worker and the tests can load it.
// It needs memfs.js.
globalThis.runGo = async function ({ wasm, args = [], input = "", files = {}, dir = "" }, write) {
  const stdin = new TextEncoder().encode(input);
  let at = 0;
  const disk = makeFS({ limit: 32 << 20 });
  disk.mkdirAll("/tmp");
  disk.mkdirAll("/work");
  disk.cd("/work");
  for (const [name, text] of Object.entries(files)) disk.put(name, text);
  if (dir) {
    // The tests of a package run in its own folder.
    disk.mkdirAll(dir);
    disk.cd("/work/" + dir);
  }
  disk.output = write;
  const fs = {
    ...disk.fs,
    read(fd, buf, offset, length, position, callback) {
      if (fd !== 0) return disk.fs.read(fd, buf, offset, length, position, callback);
      const n = Math.min(length, stdin.length - at);
      buf.set(stdin.subarray(at, at + n), offset);
      at += n;
      callback(null, n);
    },
  };
  globalThis.fs = fs;
  globalThis.process = disk.process;
  const go = new Go();
  go.argv = ["program", ...args];
  go.env = {};
  let exitCode = 0;
  go.exit = (code) => { exitCode = code; };
  const { module, instance } = await WebAssembly.instantiate(wasm, go.importObject);
  const running = go.run(instance);
  // Nothing from outside can wake this program. If it waits without a timer, it
  // would wait forever, so Go is told to report the deadlock as it normally does.
  let idle = 0;
  // A program without the js package has nobody to tell, so it is told apart here.
  const listens = WebAssembly.Module.imports(module).some((i) => i.name.startsWith("syscall/js."));
  let giveUp;
  const stuck = new Promise((resolve) => { giveUp = resolve; });
  const watch = setInterval(() => {
    idle = go._scheduledTimeouts.size === 0 ? idle + 1 : 0;
    if (go.exited || idle < 3) return;
    clearInterval(watch);
    if (!listens) {
      write(2, new TextEncoder().encode("fatal error: all goroutines are asleep - deadlock!\n"));
      exitCode = 2;
      giveUp();
      return;
    }
    go._pendingEvent = { id: 0 };
    go._resume();
  }, 50);
  try {
    await Promise.race([running, stuck]);
  } finally {
    clearInterval(watch);
  }
  return { exitCode, files: disk.changed("/work/") };
};
