// Builds a program on this computer and runs it in a worker.
import { api, buildProgram } from "./util.js";
import { checkRules, grade, gradeMine } from "./grade.js";
import { readLog } from "./steplog.js";
import { dataFiles, readProblems } from "./project.js";

const LIMIT = 10_000;
const MAX = 64 * 1024;

export function runWasm(wasm, { args, input = "", files, dir = "", limit = LIMIT, onLog, signal } = {}) {
  return new Promise((resolve, reject) => {
    const worker = new Worker("goworker.js");
    const decoders = { 1: new TextDecoder(), 2: new TextDecoder() };
    const text = { 1: "", 2: "" };
    const result = { stage: "run", exitCode: 0, timedOut: false, truncated: false, diagnostics: [], files: {} };
    let size = 0;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      worker.terminate();
      resolve({ ...result, stdout: text[1] + decoders[1].decode(), stderr: text[2] + decoders[2].decode() });
    };
    const stop = () => {
      result.timedOut = true;
      result.exitCode = -1;
      finish();
    };
    const timer = setTimeout(stop, limit);
    signal?.addEventListener("abort", stop, { once: true });
    worker.onerror = (e) => {
      finished = true;
      clearTimeout(timer);
      worker.terminate();
      reject(new Error("The program could not start: " + (e.message || "the worker failed")));
    };
    worker.onmessage = ({ data }) => {
      if (finished) return;
      if (data.done) {
        result.exitCode = data.exitCode;
        result.files = readFiles(data.files ?? []);
        if (data.crash) text[2] += data.crash;
        finish();
        return;
      }
      if (data.flood) {
        result.truncated = true;
        stop();
        return;
      }
      if (data.log) {
        onLog(data.log);
        return;
      }
      const fd = data.fd === 2 ? 2 : 1;
      const part = data.bytes.subarray(0, Math.max(0, MAX - size));
      size += data.bytes.length;
      if (part.length < data.bytes.length) result.truncated = true;
      text[fd] += decoders[fd].decode(part, { stream: true });
    };
    worker.postMessage({ wasm, args, input, files, dir, steps: Boolean(onLog) });
  });
}

// readFiles turns the files that a program wrote into text.
function readFiles(list) {
  const files = {};
  for (const [name, bytes] of list) {
    try {
      files[name] = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      files[name] = null; // not text
    }
  }
  return files;
}

const notBuilt = (built) => ({ stdout: "", exitCode: 1, timedOut: false, truncated: false, files: {}, ...built });

// runCode builds and runs a program. An exercise may bring its own main. When
// the learner writes tests, it runs them on the correct code.
export async function runCode(code, { exercise, tests = false, ...given } = {}) {
  const built = await buildProgram({ code, exercise, ...(tests && { version: 0 }) });
  if (tests && built.wasm) given = { ...given, args: ["-test.v", "-test.timeout=8s"] };
  return built.wasm ? runWasm(built.wasm, given) : notBuilt(built);
}

// prepareProject builds the program, or the tests, in one folder of a project.
export async function prepareProject(files, options = {}) {
  const built = await buildProgram({ project: files, ...options });
  return built.wasm ? built : notBuilt({ ...built, diagnostics: readProblems(built.stderr) });
}

// runProject builds and runs a project. extra are files only for this run.
export async function runProject(files, { dir = "", test = false, bench = false, extra = {}, ...given } = {}) {
  const built = await prepareProject(files, { dir, test: test || bench });
  if (!built.wasm) return built;
  const data = { ...dataFiles(files), ...extra };
  if (bench) return runWasm(built.wasm, { args: ["-test.run=^$", "-test.bench=.", "-test.benchmem", "-test.benchtime=250ms"], files: data, dir, limit: 60_000 });
  return runWasm(built.wasm, test ? { args: ["-test.v", "-test.timeout=8s"], files: data, dir } : { ...given, files: data });
}

// stepProject is stepCode for a project.
export async function stepProject(files, { dir = "", extra = {}, ...given } = {}) {
  const built = await prepareProject(files, { dir, steps: true });
  if (!built.wasm) return built;
  const log = [];
  const result = await runWasm(built.wasm, { ...given, files: { ...dataFiles(files), ...extra }, onLog: (part) => { for (const e of part) log.push(e); } });
  return { ...result, ...readLog(log) };
}

// stepCode runs a program and keeps a picture of its memory before every line.
// An exercise that is checked by tests runs those tests.
export async function stepCode(code, { exercise, test = false, ...given } = {}) {
  const built = await buildProgram({ code, exercise, test, steps: true });
  if (!built.wasm) return notBuilt(built);
  if (test) given = { ...given, args: ["-test.v", "-test.timeout=8s"] };
  const log = [];
  const result = await runWasm(built.wasm, { ...given, onLog: (part) => { for (const e of part) log.push(e); } });
  return { ...result, ...readLog(log) };
}

// checkCode grades an exercise and records the attempt.
// Practising an exercise again is recorded apart from solving it.
export async function checkCode(ex, code, { practice = false } = {}) {
  const cases = checkRules(ex.rules, code);
  let result = null;
  let failed = null; // the first example that went wrong, to step through
  if (ex.tested) {
    // The learner wrote the tests. Run them on the correct code, then on each wrong version.
    for (let v = 0; v <= ex.mistakes.length; v++) {
      const built = await buildProgram({ code, exercise: ex.id, version: v });
      if (!built.wasm) {
        result = notBuilt(built);
        break;
      }
      result = await runWasm(built.wasm, { args: ["-test.v", "-test.timeout=8s"] });
      const graded = gradeMine(result, v ? ex.mistakes[v - 1] : undefined);
      cases.push(...graded);
      if (!v && !graded[0].passed) break;
    }
  }
  if (ex.test) {
    const built = await buildProgram({ code, exercise: ex.id, test: true });
    if (built.wasm) {
      result = await runWasm(built.wasm, { args: ["-test.v", "-test.timeout=8s"] });
      cases.push(...grade(result, { test: true }));
    } else {
      result = notBuilt(built);
    }
  }
  if (ex.cases.length && result?.stage !== "build") {
    const built = await buildProgram({ code, exercise: ex.id });
    if (!built.wasm) result = notBuilt(built);
    for (const want of built.wasm ? ex.cases : []) {
      result = await runWasm(built.wasm, { input: want.input, args: want.args, files: ex.files });
      const graded = grade(result, { want });
      cases.push(...graded);
      if (graded.some((c) => !c.passed)) {
        failed = want;
        break; // the first wrong case is enough to work on
      }
    }
  }
  const passed = result.stage === "run" && cases.every((c) => c.passed);
  // While practising, only the end counts: solving it, or asking for the solution.
  const { summary } = practice && !passed ? { summary: null } : await api(`exercise/${ex.id}/${practice ? "practice" : "attempt"}`, { method: "POST", body: { passed } });
  return { passed, cases, result, summary, failed };
}
