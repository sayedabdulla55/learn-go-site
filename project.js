// What a project is: a set of files with a name each. Used by the website, the
// local server and the tests.

// PROJECT_ID is what the name of a project becomes in an address and a folder.
export const PROJECT_ID = /^[a-z0-9][a-z0-9-]{0,40}$/;

// newId makes an id from a name, one that is not taken yet.
export function newId(name, taken) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32).replace(/-+$/, "") || "project";
  const free = RESERVED.test(base) ? "my-" + base : base;
  for (let id = free, i = 2; ; id = `${free}-${i++}`) if (!taken.includes(id)) return id;
}

export const cleanName = (name) => (typeof name === "string" ? name.trim().slice(0, 60) : "") || "My project";

export const MAX_FILES = 80;
export const MAX_BYTES = 400 * 1024;

const PART = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i; // Windows cannot make these

// nameProblem says what is wrong with the name of a file, or returns "".
export function nameProblem(name) {
  if (typeof name !== "string" || !name) return "Give the file a name.";
  const parts = name.split("/");
  if (name.length > 120 || parts.length > 5) return "That name is too long.";
  if (parts.some((p) => !PART.test(p) || p.endsWith(".") || RESERVED.test(p))) return "Use letters, digits, - _ and . in names, and / for folders.";
  return "";
}

// checkFiles makes sure that files can be saved, and throws when they cannot.
export function checkFiles(files) {
  if (typeof files !== "object" || files === null || Array.isArray(files)) throw new Error("The project could not be read.");
  const names = Object.keys(files);
  if (names.length > MAX_FILES) throw new Error(`A project can have ${MAX_FILES} files.`);
  if (new Set(names.map((n) => n.toLowerCase())).size < names.length) throw new Error("Two files have the same name. On many computers, capital and small letters are not different.");
  let size = 0;
  for (const name of names) {
    const problem = nameProblem(name);
    if (problem) throw new Error(`${name}: ${problem}`);
    if (typeof files[name] !== "string") throw new Error("The project could not be read.");
    if (names.some((other) => other.startsWith(name + "/"))) throw new Error(`${name} is a file and a folder at the same time.`);
    size += files[name].length;
  }
  if (size > MAX_BYTES) throw new Error(`The files of a project can be ${MAX_BYTES / 1024} KB together.`);
  return files;
}

// moduleOf is the name in go.mod, or a plain one.
export const moduleOf = (files) => /^\s*module\s+"?([\w./~-]+)"?\s*$/m.exec(files["go.mod"] ?? "")?.[1] ?? "project";

export const dirOf = (name) => (name.includes("/") ? name.slice(0, name.lastIndexOf("/")) : "");
const isGo = (name) => name.endsWith(".go");
const isTest = (name) => name.endsWith("_test.go");

// sources lists the Go files without the tests, in the order that the steps of
// a program count them.
export const sources = (files) => Object.keys(files).filter((n) => isGo(n) && !isTest(n)).sort();

// dataFiles are the files that the program can read when it runs.
export const dataFiles = (files) => Object.fromEntries(Object.entries(files).filter(([n]) => !isGo(n) && n !== "go.mod" && n !== "go.sum"));

const packageOf = (code) => /^\s*package\s+(\w+)/m.exec(code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ""))?.[1] ?? "";

// programs lists the folders that hold a program, the main one first.
export const programs = (files) => [...new Set(sources(files).filter((n) => packageOf(files[n]) === "main").map(dirOf))].sort();

// testFolders lists the folders that have tests.
export const testFolders = (files) => [...new Set(Object.keys(files).filter(isTest).map(dirOf))].sort();

// benchmarkFolders lists the folders that measure speed.
export const benchmarkFolders = (files) => [...new Set(Object.keys(files).filter((n) => isTest(n) && /^func\s+Benchmark\w*\s*\(/m.test(files[n])).map(dirOf))].sort();

// readProblems finds the messages of the compiler about lines of a project.
export function readProblems(text) {
  const all = [];
  for (const l of text.split("\n")) {
    const m = /^(?:vet: )?(?:\.[\\/])?([\w.\\/-]+\.go):(\d+):(?:(\d+):)? (.*)$/.exec(l);
    if (m) all.push({ file: m[1].replaceAll("\\", "/"), line: Number(m[2]), column: Number(m[3] ?? 0), message: m[4] });
    else if (/^\s/.test(l) && all.length) all.at(-1).message += "\n" + l.trim().replace(/^\.[\\/]/, "");
  }
  return all;
}

/* A zip file, to take a project to a computer and back. */

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n;
});
const crc = (bytes) => {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

// zip packs files into one, inside a folder with the name of the project.
export function zip(folder, files, now = new Date()) {
  const enc = new TextEncoder();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts = [];
  const list = [];
  let at = 0;
  const add = (bytes, to) => {
    to.push(bytes);
    return bytes.length;
  };
  const record = (size, fields) => {
    const v = new DataView(new ArrayBuffer(size));
    for (const [offset, bytes, value] of fields) bytes === 4 ? v.setUint32(offset, value, true) : v.setUint16(offset, value, true);
    return new Uint8Array(v.buffer);
  };
  const names = Object.keys(files).sort();
  for (const n of names) {
    const name = enc.encode(`${folder}/${n}`);
    const body = enc.encode(files[n]);
    const same = [[0, 2, 20], [2, 2, 0x0800], [4, 2, 0], [6, 2, time], [8, 2, date], [10, 4, crc(body)], [14, 4, body.length], [18, 4, body.length], [22, 2, name.length]];
    const shift = (by) => same.map(([o, b, v]) => [o + by, b, v]);
    list.push(record(46, [[0, 4, 0x02014b50], [4, 2, 20], ...shift(6), [42, 4, at]]), name);
    at += add(record(30, [[0, 4, 0x04034b50], ...shift(4)]), parts) + add(name, parts) + add(body, parts);
  }
  const size = list.reduce((n, b) => n + b.length, 0);
  return new Blob([...parts, ...list, record(22, [[0, 4, 0x06054b50], [8, 2, names.length], [10, 2, names.length], [12, 4, size], [16, 4, at]])], { type: "application/zip" });
}
