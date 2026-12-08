// The small piece of "operating system" a Go program sees: output and input.
// A plain script, so both the worker and the tests can load it.
globalThis.runGo = async function ({ wasm, args = [], input = "", files = {} }, write) {
  const stdin = new TextEncoder().encode(input);
  let at = 0;
  const unsupported = (call) => Object.assign(new Error(call + " is not available here"), { code: "ENOSYS" });
  // A few files in memory, for reading only.
  const open = new Map();
  let nextFd = 10;
  const missing = (path) => Object.assign(new Error("no such file: " + path), { code: "ENOENT" });
  const find = (path) => {
    const name = String(path).split(/[\\/]/).filter((p) => p && p !== ".").join("/");
    return Object.hasOwn(files, name) ? new TextEncoder().encode(files[name]) : null;
  };
  const info = (size) => ({
    dev: 0, ino: 1, mode: 0o100644, nlink: 1, uid: 0, gid: 0, rdev: 0, size, blksize: 4096, blocks: 1,
    atimeMs: 0, mtimeMs: 0, ctimeMs: 0, isDirectory: () => false,
  });
  const stat = (path, callback) => {
    const data = find(path);
    return data ? callback(null, info(data.length)) : callback(missing(path));
  };
  const fs = {
    stat,
    lstat: stat,
    open(path, flags, mode, callback) {
      const data = find(path);
      if (!data) return callback(missing(path));
      open.set(++nextFd, { data, at: 0 });
      callback(null, nextFd);
    },
    fstat: (fd, callback) => (open.has(fd) ? callback(null, info(open.get(fd).data.length)) : callback(unsupported("fstat"))),
    close(fd, callback) {
      open.delete(fd);
      callback(null);
    },
    constants: { O_WRONLY: -1, O_RDWR: -1, O_CREAT: -1, O_TRUNC: -1, O_APPEND: -1, O_EXCL: -1, O_DIRECTORY: -1 },
    writeSync(fd, buf) {
      write(fd, buf.slice());
      return buf.length;
    },
    write(fd, buf, offset, length, position, callback) {
      if (fd !== 1 && fd !== 2) return callback(unsupported("write"));
      write(fd, buf.slice(offset, offset + length));
      callback(null, length);
    },
    read(fd, buf, offset, length, position, callback) {
      if (open.has(fd)) {
        const file = open.get(fd);
        const from = position ?? file.at;
        const part = file.data.subarray(from, from + length);
        buf.set(part, offset);
        if (position === null || position === undefined) file.at += part.length;
        return callback(null, part.length);
      }
      if (fd !== 0) return callback(unsupported("read"));
      const n = Math.min(length, stdin.length - at);
      buf.set(stdin.subarray(at, at + n), offset);
      at += n;
      callback(null, n);
    },
    fsync: (fd, callback) => callback(null),
  };
  for (const call of ["chmod", "chown", "fchmod", "fchown", "ftruncate", "lchown", "link", "mkdir", "readdir", "readlink", "rename",
    "rmdir", "symlink", "truncate", "unlink", "utimes"]) {
    fs[call] = (...a) => a.at(-1)(unsupported(call));
  }
  globalThis.fs = fs;
  const go = new Go();
  go.argv = ["program", ...args];
  go.env = {};
  let exitCode = 0;
  go.exit = (code) => { exitCode = code; };
  const { instance } = await WebAssembly.instantiate(wasm, go.importObject);
  const running = go.run(instance);
  // Nothing from outside can wake this program. If it waits without a timer, it
  // would wait forever, so Go is told to report the deadlock as it normally does.
  let idle = 0;
  const watch = setInterval(() => {
    idle = go._scheduledTimeouts.size === 0 ? idle + 1 : 0;
    if (go.exited || idle < 3) return;
    clearInterval(watch);
    go._pendingEvent = { id: 0 };
    go._resume();
  }, 50);
  try {
    await running;
  } finally {
    clearInterval(watch);
  }
  return { exitCode };
};
