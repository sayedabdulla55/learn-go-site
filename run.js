// Builds a program on this computer and runs it in a worker.
import { api, buildProgram } from "./util.js";
import { checkRules, grade, gradeMine } from "./grade.js";

const LIMIT = 10_000;
const MAX = 64 * 1024;

export function runWasm(wasm, { args, input = "", files, limit = LIMIT } = {}) {
  return new Promise((resolve, reject) => {
    const worker = new Worker("goworker.js");
    const decoders = { 1: new TextDecoder(), 2: new TextDecoder() };
    const text = { 1: "", 2: "" };
    const result = { stage: "run", exitCode: 0, timedOut: false, truncated: false, diagnostics: [] };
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
        if (data.crash) text[2] += data.crash;
        finish();
        return;
      }
      if (data.flood) {
        result.truncated = true;
        stop();
        return;
      }
      const fd = data.fd === 2 ? 2 : 1;
      const part = data.bytes.subarray(0, Math.max(0, MAX - size));
      size += data.bytes.length;
      if (part.length < data.bytes.length) result.truncated = true;
      text[fd] += decoders[fd].decode(part, { stream: true });
    };
    worker.postMessage({ wasm, args, input, files });
  });
}

const notBuilt = (built) => ({ stdout: "", exitCode: 1, timedOut: false, truncated: false, ...built });

// runCode builds and runs a program. An exercise may bring its own main. When
// the learner writes tests, it runs them on the correct code.
export async function runCode(code, { exercise, tests = false, ...given } = {}) {
  const built = await buildProgram({ code, exercise, ...(tests && { version: 0 }) });
  if (tests && built.wasm) given = { ...given, args: ["-test.v", "-test.timeout=8s"] };
  return built.wasm ? runWasm(built.wasm, given) : notBuilt(built);
}

// checkCode grades an exercise and records the attempt.
export async function checkCode(ex, code) {
  const cases = checkRules(ex.rules, code);
  let result = null;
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
      if (graded.some((c) => !c.passed)) break; // the first wrong case is enough to work on
    }
  }
  const passed = result.stage === "run" && cases.every((c) => c.passed);
  const { summary } = await api(`exercise/${ex.id}/attempt`, { method: "POST", body: { passed } });
  return { passed, cases, result, summary };
}
