// The Go compiler, linker and gofmt, compiled to WebAssembly, so the public
// website can build programs without a server. A plain script, so the compiler
// worker and the tests can both load it.
(() => {
  const S_IFDIR = 0o40000;
  const S_IFREG = 0o100000;
  const C = { O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, O_CREAT: 64, O_EXCL: 128, O_TRUNC: 512, O_APPEND: 1024, O_DIRECTORY: 65536 };

  const fail = (code, what) => Object.assign(new Error(`${code}: ${what}`), { code });

  // makeFS is a small file system in memory with the calls that Go's syscall package uses.
  function makeFS() {
    let write = () => {};
    const files = new Map(); // path -> { buf, size }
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
        dev: 1, ino: 1, mode: f ? S_IFREG | 0o644 : S_IFDIR | 0o755, nlink: 1, uid: 0, gid: 0, rdev: 0,
        size: f ? f.size : 0, blksize: 4096, blocks: 0, atimeMs: 0, mtimeMs: 0, ctimeMs: 0, isDirectory: () => !f,
      };
    };
    const grow = (f, need) => {
      if (need <= f.buf.length) return;
      const next = new Uint8Array(Math.max(need, f.buf.length * 2, 4096));
      next.set(f.buf.subarray(0, f.size));
      f.buf = next;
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
          f = { buf: new Uint8Array(0), size: 0 };
          files.set(p, f);
        } else if (flags & C.O_EXCL && flags & C.O_CREAT) {
          throw fail("EEXIST", p);
        }
        if (f && flags & C.O_TRUNC) f.size = 0;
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
      }),
      unlink: wrap((path) => {
        if (!files.delete(norm(path))) throw fail("ENOENT", path);
      }),
      rmdir: wrap((path) => {
        if (!dirs.delete(norm(path))) throw fail("ENOENT", path);
      }),
      ftruncate: wrap((fd, length) => {
        const f = files.get(fdOf(fd).path);
        grow(f, length);
        f.buf.fill(0, f.size, length);
        f.size = length;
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
        files.set(p, { buf, size: buf.length });
      },
      get(p) {
        const f = files.get(norm(p));
        return f ? f.buf.slice(0, f.size) : null;
      },
    };
  }

  // runTool runs one tool to the end and returns its exit code and output.
  async function runTool(module, args, disk) {
    const out = { 1: [], 2: [] };
    disk.output = (fd, bytes) => out[fd].push(bytes);
    // The tool reads its file system and process through these globals.
    globalThis.fs = disk.fs;
    globalThis.process = disk.process;
    const go = new Go();
    go.argv = args;
    go.env = { GOOS: "js", GOARCH: "wasm", GOROOT: "/goroot", HOME: "/home", TMPDIR: "/tmp", GODEBUG: "" };
    let code = 0;
    go.exit = (c) => { code = c; };
    const instance = await WebAssembly.instantiate(module, go.importObject);
    await go.run(instance);
    disk.output = () => {};
    const text = (parts) => new TextDecoder().decode(parts.length === 1 ? parts[0] : concat(parts));
    return { code, stdout: text(out[1]), stderr: text(out[2]) };
  }

  function concat(parts) {
    const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      all.set(p, at);
      at += p.length;
    }
    return all;
  }

  // blank hides comments and the inside of strings, but keeps every line and column.
  function blank(src) {
    return src.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|`[^`]*`|'(?:\\.|[^'\\\n])*'/g,
      (m) => (m.startsWith("/") ? m.replace(/[^\n]/g, " ") : m[0] + m.slice(1, -1).replace(/[^\n]/g, " ") + m.at(-1)));
  }

  const at = (src, index) => {
    const before = src.slice(0, index).split("\n");
    return { line: before.length, column: before.at(-1).length + 1 };
  };

  // readFile finds the package name, the imports and the tests of one Go file.
  function readFile(src) {
    const plain = blank(src);
    const pkg = /^\s*package\s+([A-Za-z_]\w*)/m.exec(plain)?.[1] ?? "";
    const imports = [];
    const add = (index) => {
      const m = /"((?:\\.|[^"\\])*)"|`([^`]*)`/.exec(src.slice(index));
      if (m) imports.push({ path: m[1] ?? m[2], ...at(src, index + m.index) });
    };
    for (const m of plain.matchAll(/^\s*import\s*(\(|[\w.]*\s*"|[\w.]*\s*`)/gm)) {
      if (m[1] !== "(") {
        add(m.index);
        continue;
      }
      const start = m.index + m[0].length;
      const end = plain.indexOf(")", start);
      const block = plain.slice(start, end < 0 ? undefined : end);
      for (const s of block.matchAll(/"[^"\n]*"|`[^`]*`/g)) add(start + s.index);
    }
    const tests = [...plain.matchAll(/^func\s+(Test[A-Z_0-9]\w*|Test)\s*\(\s*\w+\s+\*testing\.T\s*\)/gm)].map((m) => m[1]);
    const examples = [];
    for (const m of plain.matchAll(/^func\s+(Example\w*)\s*\(\s*\)\s*\{/gm)) {
      // An example runs only when it ends with an output comment.
      const body = src.slice(m.index, plain.indexOf("\n}", m.index) + 2);
      const out = /\/\/\s*(Unordered output|Output):[ \t]*\n?((?:[ \t]*\/\/.*\n?)*)\s*}\s*$/.exec(body);
      if (!out) continue;
      const first = /\/\/\s*(?:Unordered output|Output):[ \t]*(.*)/.exec(body)[1];
      const rest = out[2].split("\n").map((l) => l.replace(/^\s*\/\/ ?/, "")).filter((l, i, a) => i < a.length - 1 || l !== "");
      const lines = [first, ...rest].filter((l, i) => i > 0 || l !== "");
      examples.push({ name: m[1], output: lines.join("\n").trim() + (lines.length ? "\n" : ""), unordered: out[1] === "Unordered output" });
    }
    return { pkg, imports, tests, examples };
  }

  const quote = (s) => JSON.stringify(s);

  function testMain(module, internal, external) {
    const list = (kind, fn) => [...internal.map((x) => fn(x, "_test")), ...external.map((x) => fn(x, "_xtest"))].join("\n");
    const tests = list("t", (f, p) => f.tests.map((t) => `\t{${quote(t)}, ${p}.${t}},`).join("\n"));
    const examples = list("e", (f, p) => f.examples.map((e) => `\t{${quote(e.name)}, ${p}.${e.name}, ${quote(e.output)}, ${e.unordered}},`).join("\n"));
    const uses = (files) => files.some((f) => f.tests.length || f.examples.length);
    return `// Code generated by Learn Go. DO NOT EDIT.

package main

import (
	"os"
	"testing"
	"testing/internal/testdeps"
${uses(internal) ? `\t_test ${quote(module)}\n` : ""}${uses(external) ? `\t_xtest ${quote(module + "_test")}\n` : ""})

var tests = []testing.InternalTest{
${tests}
}

var examples = []testing.InternalExample{
${examples}
}

func init() {
	testdeps.ModulePath = ${quote(module)}
	testdeps.ImportPath = ${quote(module)}
}

func main() {
	m := testing.MainStart(testdeps.TestDeps{}, tests, nil, nil, examples)
	os.Exit(m.Run())
}
`;
  }

  const Z01 = "github.com/01-edu/z01";

  // Toolchain builds programs the way server/build.js does with the real go command.
  class Toolchain {
    // load(name) returns a WebAssembly.Module for "compile", "link" or "gofmt".
    // pkg(path) returns the compiled archive of a package. deps maps each
    // package to the packages it imports.
    constructor({ load, pkg, deps, version }) {
      this.load = load;
      this.pkg = pkg;
      this.deps = deps;
      this.version = version;
      this.modules = new Map();
      this.turn = Promise.resolve();
    }

    async #tool(name) {
      if (!this.modules.has(name)) this.modules.set(name, this.load(name));
      return this.modules.get(name);
    }

    // #closure lists a package and everything it imports, each once.
    #closure(paths) {
      const seen = new Set();
      const visit = (p) => {
        if (seen.has(p) || !this.deps[p]) return;
        seen.add(p);
        for (const d of this.deps[p]) visit(d);
      };
      for (const p of paths) visit(p);
      return [...seen];
    }

    async #addPackages(disk, paths) {
      await Promise.all(paths.map(async (p) => {
        if (!disk.get(`/pkg/${p}.a`)) disk.put(`/pkg/${p}.a`, await this.pkg(p));
      }));
    }

    // #check reports imports that cannot be found, the way go build does.
    #check(files, local) {
      const errors = [];
      for (const [name, f] of files) {
        for (const i of f.imports) {
          if (this.deps[i.path] || local.includes(i.path) || i.path === "unsafe") continue;
          const where = `${name}:${i.line}:${i.column}`;
          if (i.path === "C") errors.push(`${where}: cgo is not available here`);
          else if (/^[^/]*\./.test(i.path)) errors.push(`${where}: no required module provides package ${i.path}`);
          else errors.push(`${where}: package ${i.path} is not in std`);
        }
      }
      return errors;
    }

    async #compile(disk, { pkg, files, imports, local = {}, std = false }) {
      const cfg = ["# import config"];
      for (const p of new Set([...imports, "runtime"])) {
        if (p === "unsafe") continue;
        cfg.push(`packagefile ${p}=${local[p] ?? `/pkg/${p}.a`}`);
      }
      const out = `/out/${pkg}.a`;
      disk.put(`/out/${pkg}.importcfg`, cfg.join("\n") + "\n");
      const args = ["compile", "-o", out, "-p", pkg, "-lang=go1.27", "-complete", "-dwarf=false", "-c=1", "-nolocalimports",
        "-importcfg", `/out/${pkg}.importcfg`, "-pack", ...files];
      if (std) args.splice(args.indexOf("-complete"), 0, "-std");
      const r = await runTool(await this.#tool("compile"), args, disk);
      return { ...r, out };
    }

    async #link(disk, main, archives, { test = false } = {}) {
      const cfg = ["# import config"];
      for (const [p, file] of Object.entries(archives)) cfg.push(`packagefile ${p}=${file}`);
      disk.put("/out/importcfg.link", cfg.join("\n") + "\n");
      const args = ["link", "-o", "/out/program.wasm", "-importcfg", "/out/importcfg.link", "-buildmode=exe"];
      if (test) args.push("-X", "testing.testBinary=1");
      const r = await runTool(await this.#tool("link"), [...args, main], disk);
      return { ...r, wasm: r.code === 0 ? disk.get("/out/program.wasm") : null };
    }

    // The tools share the global fs and process, so jobs take turns.
    #inTurn(job) {
      const run = this.turn.then(job, job);
      this.turn = run.catch(() => {});
      return run;
    }

    // build returns { wasm } or { stderr, diagnostics }, like server/build.js.
    build(code, options) {
      return this.#inTurn(() => this.#build(code, options));
    }

    format(code) {
      return this.#inTurn(() => this.#format(code));
    }

    async #build(code, { test = "", main = "", mine = "" } = {}) {
      const library = /^\s*package\s+piscine\b/m.test(code);
      if (library && !main && !test && !mine) {
        return { stderr: "This code is in package piscine, so it is not a program by itself. Use package main to run it here.", diagnostics: [] };
      }
      if (main && !library) {
        return { stderr: "Start the file with: package piscine", diagnostics: [{ line: 1, column: 1, message: "this exercise needs the line: package piscine" }] };
      }
      const module = library ? "piscine" : "play";
      const disk = makeFS();
      disk.mkdirAll("/w");
      disk.mkdirAll("/out");
      disk.mkdirAll("/tmp");
      disk.cd("/w");
      const sources = new Map([["main.go", code]]);
      if (test) sources.set("check_test.go", test);
      if (mine) sources.set("mine_test.go", mine);
      for (const [name, src] of sources) disk.put("/w/" + name, src);
      const info = new Map([...sources].map(([name, src]) => [name, readFile(src)]));
      const wantStd = new Set();
      const errors = [];
      const fail = (r) => {
        const stderr = clean(r.stderr + r.stdout);
        return { stderr, diagnostics: diagnostics(stderr) };
      };

      if (main && !test) {
        // A library and the program that uses it.
        disk.put("/w/cmd/main.go", main);
        const cmd = readFile(main);
        errors.push(...this.#check(info, [Z01]), ...this.#check(new Map([["cmd/main.go", cmd]]), [Z01, "piscine"]));
        if (errors.length) return { stderr: errors.join("\n"), diagnostics: diagnostics(errors.join("\n")) };
        const libImports = info.get("main.go").imports.map((i) => i.path);
        const cmdImports = cmd.imports.map((i) => i.path);
        const std = this.#closure([...libImports, ...cmdImports, "runtime"].filter((p) => p !== Z01 && p !== "piscine"));
        const usesZ01 = [...libImports, ...cmdImports].includes(Z01);
        await this.#addPackages(disk, [...std, ...(usesZ01 ? this.#closure([Z01]) : [])]);
        const lib = await this.#compile(disk, { pkg: "piscine", files: ["main.go"], imports: libImports });
        if (lib.code !== 0) return fail(lib);
        const prog = await this.#compile(disk, { pkg: "main", files: ["cmd/main.go"], imports: cmdImports, local: { piscine: lib.out } });
        if (prog.code !== 0) return fail(prog);
        const archives = this.#archives([...std, ...(usesZ01 ? this.#closure([Z01]) : [])], { piscine: lib.out });
        const l = await this.#link(disk, prog.out, archives);
        return l.wasm ? { wasm: l.wasm } : fail(l);
      }

      if (test || mine) {
        const name = info.get("main.go").pkg;
        const internal = [...info].filter(([, f]) => f.pkg === name);
        const external = [...info].filter(([, f]) => f.pkg === name + "_test");
        const local = [Z01, module];
        errors.push(...this.#check(info, local));
        if (errors.length) return { stderr: errors.join("\n"), diagnostics: diagnostics(errors.join("\n")) };
        const imports = (files) => [...new Set(files.flatMap(([, f]) => f.imports.map((i) => i.path)))];
        const mainImports = ["os", "testing", "testing/internal/testdeps"];
        const all = [...imports(internal), ...imports(external), ...mainImports, "runtime"];
        const std = this.#closure(all.filter((p) => !local.includes(p)));
        const extra = all.includes(Z01) ? this.#closure([Z01]) : [];
        await this.#addPackages(disk, [...std, ...extra]);
        const pkgOut = await this.#compile(disk, { pkg: module, files: internal.map(([n]) => n), imports: imports(internal) });
        if (pkgOut.code !== 0) return fail(pkgOut);
        const own = { [module]: pkgOut.out };
        if (external.length) {
          const x = await this.#compile(disk, { pkg: module + "_test", files: external.map(([n]) => n), imports: imports(external), local: own });
          if (x.code !== 0) return fail(x);
          own[module + "_test"] = x.out;
        }
        const parsed = (files) => files.map(([, f]) => f);
        disk.put("/w/_testmain.go", testMain(module, parsed(internal), parsed(external)));
        const tm = await this.#compile(disk, { pkg: "main", files: ["/w/_testmain.go"], imports: mainImports.concat(Object.keys(own)), local: own });
        if (tm.code !== 0) return fail(tm);
        const l = await this.#link(disk, tm.out, this.#archives([...std, ...extra], own), { test: true });
        return l.wasm ? { wasm: l.wasm } : fail(l);
      }

      // A program in one file.
      errors.push(...this.#check(info, [Z01]));
      if (errors.length) return { stderr: errors.join("\n"), diagnostics: diagnostics(errors.join("\n")) };
      const { pkg, imports: found } = info.get("main.go");
      if (pkg && pkg !== "main") {
        const stderr = `main.go:1:1: package ${pkg} is not a program. Start the file with: package main`;
        return { stderr, diagnostics: diagnostics(stderr) };
      }
      const imports = found.map((i) => i.path);
      const std = this.#closure([...imports, "runtime"].filter((p) => p !== Z01));
      const extra = imports.includes(Z01) ? this.#closure([Z01]) : [];
      await this.#addPackages(disk, [...std, ...extra]);
      const prog = await this.#compile(disk, { pkg: "main", files: ["main.go"], imports });
      if (prog.code !== 0) return fail(prog);
      const l = await this.#link(disk, prog.out, this.#archives([...std, ...extra]));
      return l.wasm ? { wasm: l.wasm } : fail(l);
    }

    #archives(paths, own = {}) {
      const all = {};
      for (const p of paths) all[p] = `/pkg/${p}.a`;
      return { ...all, ...own };
    }

    // format runs gofmt, like server/build.js.
    async #format(code) {
      const disk = makeFS();
      disk.mkdirAll("/w");
      disk.cd("/w");
      disk.put("/w/main.go", code);
      const r = await runTool(await this.#tool("gofmt"), ["gofmt", "main.go"], disk);
      if (r.code === 0) return { code: r.stdout };
      const first = r.stderr.trim().split("\n")[0].replace(/^main\.go:/, "line ");
      return { error: "Fix this before formatting: " + (first || "the code could not be read") };
    }
  }

  function clean(s) {
    return s.replaceAll("\r\n", "\n").split("\n").filter((l) => !l.startsWith("# ")).map((l) => l.replace(/^\/w\//, "")).join("\n").trim();
  }

  function diagnostics(s) {
    return s.split("\n").map((l) => /^main\.go:(\d+):(?:(\d+):)? (.*)$/.exec(l)).filter(Boolean)
      .map((m) => ({ line: Number(m[1]), column: Number(m[2] ?? 0), message: m[3] }));
  }

  globalThis.GoToolchain = { Toolchain, makeFS, runTool, readFile, testMain };
})();
