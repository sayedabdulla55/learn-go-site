// Decides whether an exercise is solved. Used by the website and by the tests.

// lines ignores trailing spaces and trailing empty lines.
export function lines(s) {
  const t = s.replaceAll("\r\n", "\n").replace(/[ \t\n]+$/, "");
  return t ? t.split("\n").map((l) => l.replace(/[ \t]+$/, "")) : [];
}

// strip removes comments and the contents of strings, so rules only see real code.
export function strip(code) {
  return code.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|`[^`]*`|'(?:\\.|[^'\\\n])*'/g,
    (m) => (m.startsWith("//") || m.startsWith("/*") ? " " : m[0] + m[0]));
}

export function checkRules(rules, code) {
  const plain = strip(code);
  return rules.filter((r) => new RegExp(r.pattern).test(plain) === Boolean(r.forbid)).map((r) => ({ name: "Code requirement", passed: false, detail: r.message }));
}

// clip shortens two long lines to the part around their first difference.
function clip(want, got) {
  let i = 0;
  while (i < want.length && want[i] === got[i]) i++;
  const from = Math.max(0, i - 30);
  return [want, got].map((s) => (from ? "…" : "") + s.slice(from, from + 100) + (s.length > from + 100 ? "…" : ""));
}

// compare describes the first difference, or returns "".
export function compare(want, got) {
  const w = lines(want);
  const g = lines(got);
  for (let i = 0; i < Math.max(w.length, g.length); i++) {
    if (i >= g.length) return `Line ${i + 1} is missing. Expected: ${clip(w[i], "")[0]}`;
    if (i >= w.length) return `Line ${i + 1} is extra: ${clip(g[i], "")[0]}`;
    if (w[i] !== g[i]) {
      const [a, b] = clip(w[i], g[i]);
      return `Line ${i + 1} is different.\nExpected: ${a}\nYou got:  ${b}`;
    }
  }
  return "";
}

// quoteArgs and splitArgs turn arguments into one line, as in a terminal, and back.
export const quoteArgs = (args) => args.map((a) => (/^[^\s"']+$/.test(a) ? a : a.includes('"') ? `'${a}'` : `"${a}"`)).join(" ");

export function splitArgs(line) {
  return [...line.matchAll(/(?:[^\s"']|"[^"]*"|'[^']*')+/g)].map(([word]) => word.replace(/"([^"]*)"|'([^']*)'/g, (_, a, b) => a ?? b));
}

// readTests reads the output of go test -v. Only top level tests count.
export function readTests(out) {
  const cases = [];
  let log = [];
  for (const line of out.replaceAll("\r\n", "\n").split("\n")) {
    const l = /^\s+\w+_test\.go:\d+: (.*)$/.exec(line);
    if (l) {
      log.push(l[1]);
      continue;
    }
    const m = /--- (PASS|FAIL): (Test\S*) \(/.exec(line);
    if (!m || m[2].includes("/")) continue;
    cases.push({ name: m[2].replace(/^Test/, "").replaceAll("_", " ").trim(), passed: m[1] === "PASS", detail: log.join("\n") });
    log = [];
  }
  return cases;
}

// readBenchmarks reads the output of go test -bench, the fastest first.
export function readBenchmarks(out) {
  const all = [];
  for (const m of out.matchAll(/^Benchmark(\S*?)(?:-\d+)?\s+\d+\s+([\d.]+) ns\/op(?:.*?\s(\d+) B\/op\s+(\d+) allocs\/op)?/gm)) {
    all.push({ name: m[1].replace(/^_/, "") || "Benchmark", time: Number(m[2]), bytes: Number(m[3] ?? 0), allocs: Number(m[4] ?? 0) });
  }
  return all.sort((a, b) => a.time - b.time);
}

// howLong writes a time in nanoseconds with the unit that fits.
export function howLong(ns) {
  const [n, unit] = ns < 1000 ? [ns, "ns"] : ns < 1e6 ? [ns / 1000, "µs"] : ns < 1e9 ? [ns / 1e6, "ms"] : [ns / 1e9, "s"];
  return `${n < 10 ? n.toFixed(2) : n < 100 ? n.toFixed(1) : Math.round(n)} ${unit}`;
}

// gradeMine checks the tests a learner wrote: they must pass on the correct code,
// and fail on each version that is wrong on purpose.
export function gradeMine(result, mistake) {
  if (result.timedOut) return [{ name: "The tests finish", passed: false, detail: "They ran too long. Look for a loop that never ends." }];
  const tests = readTests(result.stdout);
  const out = (result.stdout + result.stderr).trim();
  if (mistake === undefined) {
    if (!tests.length) return [{ name: "Your tests run", passed: false, detail: "No test ran. A test is a function like func TestName(t *testing.T).\n\n" + out }];
    const failed = tests.filter((t) => !t.passed);
    return [{ name: "Your tests pass on the correct code", passed: !failed.length && result.exitCode === 0,
      detail: failed.length ? failed.map((t) => t.name + (t.detail ? ": " + t.detail : "")).join("\n") + "\n\nThe code is right, so the test expects something else." : out }];
  }
  const caught = tests.some((t) => !t.passed) || result.exitCode !== 0;
  return [{ name: "Your tests catch this mistake: " + mistake, passed: caught, detail: caught ? "" : "Every test passed, even though the code is wrong. Add a case that shows the mistake." }];
}

// grade checks one finished run.
export function grade(result, { test, want }) {
  if (result.timedOut) return [{ name: "The program finishes", passed: false, detail: "It ran too long. Look for a loop that never ends." }];
  if (test) {
    const cases = readTests(result.stdout);
    if (!cases.length || (result.exitCode !== 0 && cases.every((c) => c.passed))) {
      cases.push({ name: "The tests finish", passed: false, detail: (result.stdout + result.stderr).trim() });
    }
    return cases;
  }
  const cases = [];
  const exit = want.exit ?? 0;
  if (result.exitCode !== exit) {
    cases.push({ name: exit ? `The program exits with code ${exit}` : "The program exits cleanly", passed: false, detail: result.stderr.trim() || `It exited with code ${result.exitCode}.` });
  }
  const detail = compare(want.output, result.stdout);
  const input = lines(want.input ?? "");
  const given = want.args?.length ? " for the arguments " + quoteArgs(want.args) : input.length ? " for the input " + input.join(", ") : "";
  cases.push({ name: "The output matches" + given, passed: !detail, detail });
  for (const [name, text] of Object.entries(want.wrote ?? {})) {
    const got = result.files?.[name];
    const wrong = got === undefined ? "The program did not write this file." : got === null ? "What is in it is not text." : compare(text, got);
    cases.push({ name: `The file ${name} is right`, passed: !wrong, detail: wrong });
  }
  return cases;
}
