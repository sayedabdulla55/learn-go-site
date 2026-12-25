// The public website has no server. This file answers the same requests that
// server/http.js answers, inside the browser: progress and code are kept in
// this browser's storage, and Go is compiled by a worker.
import { Progress, cleanProgress, emptyProgress, dayOf } from "./progress.js";
import { forBrowser, searchDocs, withoutSolution } from "./course-view.js";
import { DEFAULT_MODEL, MODEL_ID, askGemini, buildRequest, checkKey, listModels } from "./gemini.js";
import { Cloud, keyStore } from "./account.js";
import { Sync } from "./sync.js";
import { firebase } from "./firebase-config.js";
import { PROJECT_ID, checkFiles, cleanName, moduleOf, sources } from "./project.js";

const PREFIX = "learn-go:";
let sync = null;

const read = (name, fallback) => {
  try {
    const v = localStorage.getItem(PREFIX + name);
    return v === null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
};

const store = (name, v) => {
  try {
    if (v === null) localStorage.removeItem(PREFIX + name);
    else localStorage.setItem(PREFIX + name, JSON.stringify(v));
  } catch {
    throw new Error("This browser's storage is full or turned off, so your work cannot be kept. Open Save and download a copy.");
  }
  if (name === "progress" || name.startsWith("code:")) sync?.changed();
};

const names = (prefix) => {
  const out = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith(PREFIX + prefix)) out.push(k.slice(PREFIX.length));
  }
  return out;
};

function loadProgress() {
  try {
    return cleanProgress(read("progress", null) ?? emptyProgress());
  } catch {
    return emptyProgress();
  }
}

const progress = new Progress(loadProgress(), { persist: (p) => store("progress", p) });

// Another tab of the website may change the progress too.
addEventListener("storage", (e) => {
  if (e.key === PREFIX + "progress") progress.p = loadProgress();
});

/* The account keeps a locked copy of the work in the cloud. */

sync = new Sync({
  cloud: firebase ? new Cloud(firebase) : null, keys: keyStore, progress,
  storage: { read, store, names },
  onChange: (codes) => document.dispatchEvent(new CustomEvent("learn-go-synced", { detail: { codes } })),
});
sync.start();

// Fetch news when the person comes back to this tab, at most once a minute.
let lastLook = Date.now();
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && Date.now() - lastLook > 60_000) {
    lastLook = Date.now();
    sync.sync().catch(() => {});
  } else if (document.visibilityState === "hidden" && sync.session?.dirty) {
    sync.sync().catch(() => {});
  }
});

const password = (v) => (typeof v === "string" ? v : "");

const files = new Map();
const data = (name) => {
  if (!files.has(name)) {
    // no-cache asks the server whether the file changed, so lessons and
    // exercises from a new version of the site always arrive together.
    const early = name === "state.json" ? globalThis.earlyState : null;
    if (early) globalThis.earlyState = null; // only the first time
    files.set(name, (early ?? fetch("data/" + name, { cache: "no-cache" })).then((res) => {
      if (!res.ok) throw new Error(res.status === 404 ? "That page does not exist." : "Could not load the lesson. Check your internet connection.");
      return res.json();
    }).catch((err) => {
      files.delete(name);
      throw err;
    }));
  }
  return files.get(name);
};

const ID = /^[a-z0-9][a-z0-9-]{0,80}$/;

async function lesson(id) {
  if (!ID.test(id)) throw new Error("There is no lesson with that name.");
  return data(`lessons/${id}.json`).catch(() => { throw new Error("There is no lesson with that name."); });
}

async function exercise(id) {
  const ex = (await data("exercises.json"))[id];
  if (!ex) throw new Error("There is no exercise with that name.");
  return ex;
}

const codeKey = async (id) => {
  if (id !== "playground") await exercise(id);
  return "code:" + id;
};

const ok = () => ({ ok: true, summary: progress.summary() });

/* Projects are kept next to the code of the exercises, so they are saved,
   downloaded and synced the same way. A deleted one leaves a small note, so
   another device does not bring it back. */

const projectKey = (id) => {
  if (!PROJECT_ID.test(id)) throw new Error("There is no project with that name.");
  return "code:ws-" + id;
};

function readProject(id) {
  try {
    const p = JSON.parse(read(projectKey(id), null));
    if (!p || p.deleted) return null;
    return { id, name: cleanName(p.name), audit: String(p.audit ?? ""), changed: Number(p.changed) || 0, files: checkFiles(p.files) };
  } catch {
    return null;
  }
}

const project = (id) => {
  const p = readProject(id);
  if (!p) throw new Error("There is no project with that name.");
  return p;
};

const text = (v) => {
  if (typeof v !== "string") throw new Error("The request could not be read.");
  return v;
};

/* The tutor: the key stays in this browser and goes only to Google. */

function tutorConfig() {
  const c = { key: "", model: DEFAULT_MODEL, dailyCap: 100, day: "", used: 0, ...read("tutor", {}) };
  const today = dayOf(new Date());
  return c.day === today ? c : { ...c, day: today, used: 0 };
}

function tutorStatus() {
  const c = tutorConfig();
  return { ready: c.key !== "", keyHint: c.key.length >= 8 ? "…" + c.key.slice(-4) : "", model: c.model, dailyCap: c.dailyCap, used: c.used };
}

export async function* ask(question, signal) {
  buildRequest(question);
  const c = tutorConfig();
  if (!c.key) throw new Error("Add a Gemini API key in Settings first.");
  if (c.used >= c.dailyCap) throw new Error(`You reached your own limit of ${c.dailyCap} questions today. You can change it in Settings.`);
  c.used++;
  store("tutor", c);
  yield* askGemini({ key: c.key, model: c.model, question, signal });
}

/* Building programs. */

let worker = null;
let nextId = 0;
const waiting = new Map();

function compiler() {
  if (worker) return worker;
  worker = new Worker("compiler.js");
  worker.onmessage = ({ data: m }) => {
    if ("notice" in m) {
      document.dispatchEvent(new CustomEvent("learn-go-notice", { detail: m.notice }));
      return;
    }
    if (m.progress) {
      document.dispatchEvent(new CustomEvent("learn-go-saving", { detail: m.progress }));
      return;
    }
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    w?.(m);
  };
  worker.onerror = () => {
    for (const w of waiting.values()) w({ error: "The Go compiler stopped. Try again." });
    waiting.clear();
    worker = null;
  };
  return worker;
}

// call sends one job to the compiler worker. A job that hangs restarts the worker.
function call(op, code, options) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    const w = compiler();
    const timer = setTimeout(() => {
      waiting.delete(id);
      w.terminate();
      if (worker === w) worker = null;
      for (const other of waiting.values()) other({ error: "The Go compiler was restarted. Try again." });
      waiting.clear();
      resolve({ stderr: "Building took too long and was stopped.", diagnostics: [] });
    }, 180_000);
    waiting.set(id, (m) => {
      clearTimeout(timer);
      if (m.error) reject(new Error(m.error));
      else resolve(m);
    });
    w.postMessage({ id, op, code, options });
  });
}

// saveForOffline downloads the compiler and every package that the lessons use.
export function saveForOffline() {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    waiting.set(id, (m) => (m.error ? reject(new Error(m.error)) : resolve(m)));
    compiler().postMessage({ id, op: "save" });
  });
}

// build answers like the server's POST /api/build: { wasm } or the compiler's messages.
export async function build(input) {
  if (input.project) {
    const files = checkFiles(input.project);
    const r = await call("project", files, { module: moduleOf(files), order: sources(files), dir: input.dir ?? "", test: input.test === true, steps: input.steps === true });
    return r.wasm ? { wasm: r.wasm.buffer.slice(r.wasm.byteOffset, r.wasm.byteOffset + r.wasm.byteLength) } : { stage: "build", stderr: r.stderr, diagnostics: [] };
  }
  const ex = input.exercise ? await exercise(input.exercise) : { main: "", test: "", tested: "", buggy: [] };
  let r;
  if (ex.tested) {
    const v = input.version ?? 0;
    if (!Number.isInteger(v) || v < 0 || v > ex.buggy.length) throw new Error("There is no such version.");
    r = await call("build", v ? ex.buggy[v - 1] : ex.tested, { mine: text(input.code) });
  } else {
    r = await call("build", text(input.code), { main: ex.main, test: input.test ? ex.test : "", steps: input.steps === true });
  }
  return r.wasm ? { wasm: r.wasm.buffer.slice(r.wasm.byteOffset, r.wasm.byteOffset + r.wasm.byteLength) } : { stage: "build", stderr: r.stderr, diagnostics: r.diagnostics };
}

/* The rest of the requests, by method and path. */

const routes = {
  "GET state": async () => ({
    modules: (await data("state.json")).modules, progress: progress.p, summary: progress.summary(), notice: "",
    go: (await data("state.json")).go, canRun: true,
  }),
  "GET lesson/:id": async (id) => {
    const l = await lesson(id);
    progress.visit(id);
    const code = {};
    for (const b of l.blocks) {
      const saved = b.exercise ? read("code:" + b.id, null) : null;
      if (saved !== null) code[b.id] = saved;
    }
    return { lesson: forBrowser(l), code };
  },
  "POST lesson/:id/done": async (id) => {
    progress.finishLesson((await lesson(id)).id);
    return ok();
  },
  "POST lesson/:id/notes": async (id, body) => {
    progress.setNotes((await lesson(id)).id, text(body.notes));
    return ok();
  },
  "GET projects": async () => ({
    projects: names("code:ws-").map((n) => readProject(n.slice(8))).filter(Boolean).map(({ files: _, ...p }) => p).sort((a, b) => b.changed - a.changed),
    audits: await data("audits.json"),
  }),
  "GET project/:id": (id) => project(id),
  "PUT project/:id": (id, body) => {
    let files = checkFiles(body.files);
    const before = body.changed && readProject(id);
    if (before) {
      const mine = Object.fromEntries(body.changed.filter((n) => files[n] !== undefined).map((n) => [n, files[n]]));
      const gone = new Set(body.removed ?? []);
      files = checkFiles({ ...Object.fromEntries(Object.entries(before.files).filter(([n]) => !gone.has(n))), ...mine });
    }
    store(projectKey(id), JSON.stringify({ name: cleanName(body.name), audit: text(body.audit ?? ""), changed: Date.now(), files }));
    return { ok: true };
  },
  "DELETE project/:id": (id) => {
    project(id);
    store(projectKey(id), JSON.stringify({ deleted: true }));
    return { ok: true };
  },
  "GET audit/:id": (id) => data(`audits/${id}.json`),
  "POST exercise/:id/practice": async (id, body) => {
    progress.practise((await exercise(id)).id, body.passed === true);
    return ok();
  },
  "POST format": async (_, body) => {
    const r = await call("format", text(body.code));
    if (r.error) throw new Error(r.error);
    return { code: r.code };
  },
  "POST exercise/:id/attempt": async (id, body) => {
    progress.attempt((await exercise(id)).id, body.passed === true);
    return ok();
  },
  "POST exercise/:id/solution": async (id) => {
    const ex = await exercise(id);
    progress.reveal(id);
    return { code: ex.solution };
  },
  "GET code/:id": async (id) => ({ code: read(await codeKey(id), null) }),
  // This must not wait for a download: the page may be closing.
  "PUT code/:id": (id, body) => {
    if (!ID.test(id) || id.startsWith("ws-")) throw new Error("There is no exercise with that name.");
    store("code:" + id, text(body.code));
    return ok();
  },
  "DELETE code/:id": async (id) => {
    store(await codeKey(id), null);
    return ok();
  },
  "POST quiz/:id": async (id, body) => {
    const q = (await data("questions.json"))[id];
    if (!q) throw new Error("There is no question with that name.");
    progress.answer(id, body.choice === q.answer);
    return ok();
  },
  "GET checkpoint": async () => ({
    levels: (await data("checkpoint.json")).map((l) => ({ ...l, exercises: l.exercises.map(withoutSolution) })),
    results: progress.p.checkpoints,
  }),
  "POST checkpoint": async (_, { level, of, minutes }) => {
    if (![level, of, minutes].every((n) => Number.isInteger(n) && n >= 0 && n < 10_000)) throw new Error("The result could not be read.");
    progress.finishCheckpoint({ level, of, minutes });
    return ok();
  },
  "GET review": async () => {
    const all = await data("questions.json");
    const questions = progress.due().map((id) => all[id]).filter(Boolean);
    for (let i = questions.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [questions[i], questions[j]] = [questions[j], questions[i]];
    }
    const exercises = await data("exercises.json");
    return { questions, exercises: progress.dueExercises().map((id) => exercises[id]).filter(Boolean).map(withoutSolution) };
  },
  "GET reference": () => data("reference.json"),
  "GET search": async (_, __, query) => ({ hits: searchDocs(await data("search.json"), query.get("q") ?? "") }),
  "POST goal": (_, { goal }) => {
    if (!Number.isInteger(goal)) throw new Error("The goal must be a whole number.");
    progress.setGoal(goal);
    return ok();
  },
  "GET tutor": () => tutorStatus(),
  "POST tutor": (_, { key, model, dailyCap }) => {
    const c = tutorConfig();
    if (key !== undefined) c.key = checkKey(key);
    if (model !== undefined) {
      if (typeof model !== "string" || !MODEL_ID.test(model)) throw new Error("That is not a valid model name.");
      c.model = model;
    }
    if (dailyCap !== undefined) c.dailyCap = Math.min(Math.max(Math.round(Number(dailyCap)) || 100, 1), 1000);
    store("tutor", c);
    return tutorStatus();
  },
  "GET account": () => sync.status(),
  "POST account/signup": async (_, b) => { await sync.signUp(b.username, password(b.password)); return sync.status(); },
  "POST account/signin": async (_, b) => { await sync.signIn(b.username, password(b.password)); return sync.status(); },
  "POST account/unlock": async (_, b) => { await sync.unlock(password(b.password)); return sync.status(); },
  "POST account/sync": async () => { await sync.sync(); return sync.status(); },
  "POST account/signout": async (_, b) => { await sync.signOut({ force: b.force === true }); return sync.status(); },
  "POST account/password": async (_, b) => { await sync.changePassword(password(b.current), password(b.next)); return sync.status(); },
  "POST account/delete": async (_, b) => { await sync.deleteAccount(password(b.password)); return sync.status(); },
  "GET tutor/models": async () => {
    const c = tutorConfig();
    if (!c.key) throw new Error("Add a Gemini API key first.");
    return { models: await listModels({ key: c.key }) };
  },
};

const table = Object.entries(routes).map(([key, fn]) => {
  const [method, path] = key.split(" ");
  return { method, fn, pattern: new RegExp("^" + path.replace(":id", "([a-z0-9-]+)") + "$") };
});

// handle answers one request like the server would, with a copy of the result.
export async function handle(method, path, body) {
  const url = new URL(path, "https://x/");
  const name = decodeURIComponent(url.pathname.slice(1));
  for (const r of table) {
    const m = r.method === method && r.pattern.exec(name);
    if (m) return structuredClone(await r.fn(m[1], body ?? {}, url.searchParams));
  }
  throw new Error("That page does not exist.");
}

/* Saving: the public website keeps work in this browser. A download is the backup. */

export function exportWork() {
  const code = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith(PREFIX + "code:")) code[k.slice(PREFIX.length + 5)] = read(k.slice(PREFIX.length), "");
  }
  return { app: "learn-go", version: 1, saved: new Date().toISOString(), progress: progress.p, code };
}

export function importWork(file) {
  if (file?.app !== "learn-go" || typeof file.code !== "object" || file.code === null) throw new Error("This is not a Learn Go file.");
  const p = cleanProgress(file.progress);
  const code = Object.entries(file.code).filter(([id, c]) => ID.test(id) && typeof c === "string");
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const k = localStorage.key(i);
    if (k?.startsWith(PREFIX + "code:")) localStorage.removeItem(k);
  }
  for (const [id, c] of code) store("code:" + id, c);
  progress.p = p;
  store("progress", p);
  return code.length;
}
