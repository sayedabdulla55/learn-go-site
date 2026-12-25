// A small file system in memory. The Go compiler of the public website uses it,
// and so does every program, so a program can read and write files without
// touching this computer. A plain script, so workers and tests can load it.
(() => {
  const S_IFDIR = 0o40000;
  const S_IFREG = 0o100000;
  const C = { O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, O_CREAT: 64, O_EXCL: 128, O_TRUNC: 512, O_APPEND: 1024, O_DIRECTORY: 65536 };

  const fail = (code, what) => Object.assign(new Error(`${code}: ${what}`), { code });

  // makeFS is a small file system in memory with the calls that Go's syscall package uses.
  // limit is the most bytes that all files may hold together.
  function makeFS({ limit = Infinity } = {}) {
    let write = () => {};
    const files = new Map(); // path -> { buf, size, ino, time }
    const written = new Set(); // the files that a program made or changed
    let inodes = 1;
    const dirs = new Set(["/"]);
    const fds = new Map();
    let nextFd = 10;
    let cwd = "/";

    const norm = (p) => {
      const parts = [];
      for (const part of (String(p).startsWith("/") ? String(p) : cwd + "/" + p).split("/")) {
        if (!part || part === ".") continue;
        if (part === "..") parts.pop();
        else parts.push(part);
      }
      return "/" + parts.join("/");
    };
    const parent = (p) => p.slice(0, p.lastIndexOf("/")) || "/";
    const stat = (p) => {
      const f = files.get(p);
      if (!f && !dirs.has(p)) return null;
      return {
        dev: 1, ino: f ? f.ino : 1, mode: f ? S_IFREG | 0o644 : S_IFDIR | 0o755, nlink: 1, uid: 0, gid: 0, rdev: 0,
        size: f ? f.size : 0, blksize: 4096, blocks: 0, atimeMs: f?.time ?? 0, mtimeMs: f?.time ?? 0, ctimeMs: f?.time ?? 0, isDirectory: () => !f,
      };
    };
    const grow = (f, need) => {
      if (need <= f.buf.length) return;
      if (limit < Infinity && need - f.size + [...files.values()].reduce((n, x) => n + x.size, 0) > limit) throw fail("ENOSPC", "the files are too large");
      const next = new Uint8Array(Math.max(need, f.buf.length * 2, 4096));
      next.set(f.buf.subarray(0, f.size));
      f.buf = next;
    };
    const touch = (p, f) => {
      f.time = Date.now();
      written.add(p);
    };
    const fdOf = (fd) => {
      const o = fds.get(fd);
      if (!o) throw fail("EBADF", String(fd));
      return o;
    };
    // Every call takes a Node style callback as its last argument.
    const wrap = (fn) => (...a) => {
      const cb = a.pop();
      let v;
      try {
        v = fn(...a);
      } catch (err) {
        return cb(err.code ? err : fail("EIO", err.message));
      }
      cb(null, v);
    };

    const fs = {
      constants: C,
      writeSync(fd, buf) {
        if (fd === 1 || fd === 2) {
          write(fd, buf.slice());
          return buf.length;
        }
        throw fail("EBADF", String(fd));
      },
      write: wrap((fd, buf, offset, length, position) => {
        if (fd === 1 || fd === 2) {
          write(fd, buf.slice(offset, offset + length));
          return length;
        }
        const o = fdOf(fd);
        const f = files.get(o.path);
        if (!f) throw fail("EISDIR", o.path);
        const at = position ?? (o.append ? f.size : o.pos);
        grow(f, at + length);
        f.buf.set(buf.subarray(offset, offset + length), at);
        f.size = Math.max(f.size, at + length);
        touch(o.path, f);
        if (position === null || position === undefined) o.pos = at + length;
        return length;
      }),
      read: wrap((fd, buf, offset, length, position) => {
        if (fd === 0) return 0;
        const o = fdOf(fd);
        const f = files.get(o.path);
        if (!f) throw fail("EISDIR", o.path);
        const at = position ?? o.pos;
        const n = Math.max(0, Math.min(length, f.size - at));
        buf.set(f.buf.subarray(at, at + n), offset);
        if (position === null || position === undefined) o.pos = at + n;
        return n;
      }),
      open: wrap((path, flags, mode) => {
        const p = norm(path);
        let f = files.get(p);
        if (dirs.has(p)) {
          if (flags & (C.O_WRONLY | C.O_RDWR)) throw fail("EISDIR", p);
        } else if (!f) {
          if (!(flags & C.O_CREAT)) throw fail("ENOENT", p);
          if (!dirs.has(parent(p))) throw fail("ENOENT", p);
          f = { buf: new Uint8Array(0), size: 0, ino: ++inodes, time: 0 };
          files.set(p, f);
          touch(p, f);
        } else if (flags & C.O_EXCL && flags & C.O_CREAT) {
          throw fail("EEXIST", p);
        }
        if (f && flags & C.O_TRUNC && f.size) {
          f.size = 0;
          touch(p, f);
        }
        fds.set(++nextFd, { path: p, pos: 0, append: Boolean(flags & C.O_APPEND) });
        return nextFd;
      }),
      close: wrap((fd) => {
        fds.delete(fd);
      }),
      fstat: wrap((fd) => stat(fdOf(fd).path)),
      stat: wrap((path) => stat(norm(path)) ?? (() => { throw fail("ENOENT", path); })()),
      lstat: wrap((path) => stat(norm(path)) ?? (() => { throw fail("ENOENT", path); })()),
      mkdir: wrap((path) => {
        const p = norm(path);
        if (dirs.has(p) || files.has(p)) throw fail("EEXIST", p);
        if (!dirs.has(parent(p))) throw fail("ENOENT", p);
        dirs.add(p);
      }),
      readdir: wrap((path) => {
        const p = norm(path);
        if (!dirs.has(p)) throw fail("ENOTDIR", p);
        const prefix = p === "/" ? "/" : p + "/";
        const names = new Set();
        for (const x of [...files.keys(), ...dirs]) {
          if (x !== p && x.startsWith(prefix)) names.add(x.slice(prefix.length).split("/")[0]);
        }
        return [...names];
      }),
      rename: wrap((from, to) => {
        const a = norm(from);
        const b = norm(to);
        if (!files.has(a)) throw fail("ENOENT", a);
        files.set(b, files.get(a));
        files.delete(a);
        written.delete(a);
        written.add(b);
      }),
      unlink: wrap((path) => {
        const p = norm(path);
        if (dirs.has(p)) throw fail("EPERM", p);
        if (!files.delete(p)) throw fail("ENOENT", path);
        written.delete(p);
      }),
      rmdir: wrap((path) => {
        const p = norm(path);
        if (files.has(p)) throw fail("ENOTDIR", p);
        if (!dirs.has(p)) throw fail("ENOENT", path);
        if ([...files.keys(), ...dirs].some((x) => x.startsWith(p + "/"))) throw fail("ENOTEMPTY", p);
        dirs.delete(p);
      }),
      ftruncate: wrap((fd, length) => {
        const f = files.get(fdOf(fd).path);
        grow(f, length);
        f.buf.fill(0, Math.min(f.size, length), length);
        f.size = length;
        touch(fdOf(fd).path, f);
      }),
      truncate: wrap((path, length) => {
        const f = files.get(norm(path));
        if (!f) throw fail("ENOENT", path);
        grow(f, length);
        f.size = length;
      }),
      fsync: wrap(() => {}),
      chmod: wrap(() => {}),
      fchmod: wrap(() => {}),
      chown: wrap(() => {}),
      fchown: wrap(() => {}),
      lchown: wrap(() => {}),
      utimes: wrap(() => {}),
      readlink: wrap((path) => { throw fail("EINVAL", path); }),
      symlink: wrap((path) => { throw fail("ENOSYS", path); }),
      link: wrap((path) => { throw fail("ENOSYS", path); }),
    };

    return {
      fs,
      // output receives what a tool writes to its standard output and error.
      set output(fn) {
        write = fn;
      },
      process: {
        getuid: () => -1, getgid: () => -1, geteuid: () => -1, getegid: () => -1, getgroups: () => [], pid: 1, ppid: 0,
        umask: () => 0o22, cwd: () => cwd, chdir: (p) => { cwd = norm(p); },
      },
      cd(p) {
        cwd = norm(p);
      },
      mkdirAll(p) {
        let at = "";
        for (const part of norm(p).split("/").filter(Boolean)) dirs.add((at += "/" + part));
      },
      put(p, data) {
        p = norm(p);
        this.mkdirAll(parent(p));
        const buf = typeof data === "string" ? new TextEncoder().encode(data) : data;
        files.set(p, { buf, size: buf.length, ino: ++inodes, time: 0 });
      },
      get(p) {
        const f = files.get(norm(p));
        return f ? f.buf.slice(0, f.size) : null;
      },
      // changed lists the files that were made or changed, with what is in them.
      changed(root) {
        return [...written].sort().map((p) => [p.startsWith(root) ? p.slice(root.length) : p, this.get(p)]);
      },
    };
  }

  globalThis.makeFS = makeFS;
})();
