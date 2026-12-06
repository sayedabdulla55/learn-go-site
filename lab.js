// Editors, program output and exercises.
import {
  EditorView, EditorState, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, Prec,
  history, historyKeymap, defaultKeymap, indentMore, indentLess, indentUnit, bracketMatching, indentOnInput,
  syntaxHighlighting, HighlightStyle, closeBrackets, closeBracketsKeymap, go, tags as t,
} from "./lib/lib.js";
import { h, api, toast, markdown, snippet, plural } from "./util.js";
import { runCode, checkCode } from "./run.js";
import { quoteArgs, splitArgs } from "./grade.js";

const colors = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword, t.operatorKeyword], class: "hl-k" },
  { tag: [t.string, t.character, t.special(t.string)], class: "hl-s" },
  { tag: t.comment, class: "hl-c" },
  { tag: [t.number, t.bool, t.null], class: "hl-n" },
  { tag: t.typeName, class: "hl-t" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.function(t.definition(t.variableName))], class: "hl-f" },
]);

// The tutor reads this to know what the learner is looking at.
export const focus = { task: "", code: () => "", output: "" };

// Editors with changes that are not saved yet. Leaving the page saves them.
const unsaved = new Set();
addEventListener("visibilitychange", () => document.hidden && [...unsaved].forEach((save) => save()));
addEventListener("pagehide", () => [...unsaved].forEach((save) => save()));

export function editor(code, { label, onRun, onChange, onFocus }) {
  let timer;
  const forget = () => {
    clearTimeout(timer);
    unsaved.delete(save);
  };
  const save = () => {
    forget();
    onChange(view.state.doc.toString());
  };
  const view = new EditorView({
    state: EditorState.create({
      doc: code,
      extensions: [
        lineNumbers(), highlightActiveLine(), highlightActiveLineGutter(), drawSelection(), history(),
        bracketMatching(), indentOnInput(), closeBrackets(), go(), syntaxHighlighting(colors),
        indentUnit.of("\t"), EditorState.tabSize.of(4),
        EditorView.contentAttributes.of({ "aria-label": label + ". Press Escape, then Tab to leave the editor.", spellcheck: "false" }),
        Prec.highest(keymap.of([
          { key: "Mod-Enter", run: () => (onRun(), true) },
        ])),
        keymap.of([
          { key: "Tab", run: ({ state, dispatch }) => {
            if (!state.selection.main.empty) return indentMore({ state, dispatch });
            dispatch(state.update(state.replaceSelection("\t"), { scrollIntoView: true, userEvent: "input" }));
            return true;
          }, shift: indentLess },
          ...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap,
        ]),
        EditorView.updateListener.of((u) => {
          if (u.focusChanged && u.view.hasFocus) onFocus?.();
          if (u.focusChanged && !u.view.hasFocus && unsaved.has(save)) save();
          if (u.docChanged && onChange) {
            clearTimeout(timer);
            unsaved.add(save);
            timer = setTimeout(save, 600);
          }
        }),
      ],
    }),
  });
  return {
    el: view.dom,
    get: () => view.state.doc.toString(),
    set: (s) => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: s } }),
    stopSaving: forget,
    goTo(line) {
      const l = view.state.doc.line(Math.min(Math.max(line, 1), view.state.doc.lines));
      view.dispatch({ selection: { anchor: l.from }, scrollIntoView: true });
      view.focus();
    },
  };
}

// printResult shows what a program did.
export function printResult(box, res, { ed, explain }) {
  box.replaceChildren();
  const add = (cls, text) => box.append(h("p", { class: "status " + cls }, text));
  let problem = "";
  if (res.stage === "build") {
    add("bad", res.diagnostics.length ? `The compiler found ${plural(res.diagnostics.length, "problem")}.` : "The program could not be built.");
    problem = res.stderr;
  } else {
    if (res.stdout) box.append(h("pre", { tabindex: "0" }, res.stdout));
    if (res.stderr) box.append(h("pre", { class: "err", tabindex: "0" }, res.stderr));
    if (res.timedOut) add("bad", "The program was stopped because it ran too long or printed too much. Look for a loop that never ends.");
    else if (res.exitCode !== 0) add("bad", `The program stopped with exit code ${res.exitCode}.`);
    else if (!res.stdout && !res.stderr) add("", "The program finished without printing anything.");
    if (res.truncated) add("", "The output was very long, so only the first part is shown.");
    if (res.timedOut || res.exitCode !== 0) problem = res.stderr || "The program ran too long.";
  }
  if (res.stage === "build") {
    if (res.diagnostics.length) {
      for (const d of res.diagnostics) {
        box.append(h("button", { type: "button", class: "plain", onclick: () => ed.goTo(d.line) }, `Line ${d.line}`),
          h("pre", { class: "err" }, d.message));
      }
    } else box.append(h("pre", { class: "err", tabindex: "0" }, res.stderr));
  }
  focus.output = (res.stdout + "\n" + res.stderr).trim();
  if (problem && explain) box.append(h("button", { type: "button", class: "plain", onclick: explain }, "Ask the tutor about this"));
}

// busy disables a button and shows progress while fn runs.
async function busy(button, text, fn) {
  if (button.disabled) return;
  const old = button.textContent;
  button.disabled = true;
  button.textContent = text;
  try {
    return await fn();
  } catch (err) {
    toast(err.message);
  } finally {
    button.disabled = false;
    button.textContent = old;
  }
}

// lab is an editor with a Run button.
export function lab({ code, input, args = [], files = {}, label, hasInput, onChange, reset, ask, stretch }) {
  const out = h("div", { class: "out", hidden: true, "aria-live": "polite" });
  const stdin = hasInput || input ? h("textarea", { rows: 3, "aria-label": "Program input", placeholder: "What the program reads, one line at a time" }) : null;
  if (stdin) stdin.value = input || "";
  const argBox = hasInput || args.length ? h("input", { type: "text", "aria-label": "Program arguments", placeholder: "Arguments, for example: hello \"two words\"", autocomplete: "off", spellcheck: "false" }) : null;
  if (argBox) argBox.value = quoteArgs(args);
  const watch = () => Object.assign(focus, { task: "", code: ed.get, output: "" });
  const run = () => busy(runButton, "Running…", async () => {
    watch();
    const res = await runCode(ed.get(), { input: stdin?.value ?? "", args: argBox ? splitArgs(argBox.value) : [], files });
    out.hidden = false;
    printResult(out, res, { ed, explain: () => ask("Explain this error in simple words.") });
  });
  const ed = editor(code, { label, onRun: run, onChange, onFocus: watch });
  const runButton = h("button", { type: "button", class: "primary", onclick: run, title: "Ctrl+Enter" }, "Run");
  const el = h("div", { class: "lab" + (stretch ? " stretch" : "") }, ed.el,
    argBox && h("label", { class: "given" }, "Arguments", argBox),
    stdin && h("label", { class: "given" }, "Input", stdin),
    fileList(files),
    h("div", { class: "tools" }, runButton, formatButton(ed), h("span", { class: "gap" }),
      h("button", { type: "button", class: "plain", onclick: () => { ed.set(reset ?? code); out.hidden = true; } }, "Reset")),
    out);
  return { el, ed };
}

function formatButton(ed) {
  const b = h("button", { type: "button", class: "plain", onclick: () => busy(b, "Formatting…", async () => {
    const { code } = await api("format", { method: "POST", body: { code: ed.get() } });
    ed.set(code);
  }) }, "Format");
  return b;
}

// fileList shows the files a program may read.
const fileList = (files) => Object.entries(files).map(([name, text]) =>
  h("details", { class: "given" }, h("summary", {}, "File: " + name), snippet(text)));

// task is an exercise that is checked automatically. In an exam there are no
// hints, no solution and no tutor.
export function task(ex, { saved, state, ask, onSummary, exam = false }) {
  const out = h("div", { class: "out", hidden: true, "aria-live": "polite" });
  const hints = h("ol", { class: "hints", hidden: true });
  const extra = h("div", { class: "compare", hidden: true });
  const passedNote = h("span", { class: "passed" }, state?.passed ? "Solved" : "");
  let shown = 0;
  let attempts = state?.attempts || 0;
  let revealed = Boolean(state?.revealed || state?.passed);

  const watch = () => Object.assign(focus, { task: ex.title + "\n" + ex.text, code: ed.get, output: "" });
  const save = (code) => api("code/" + ex.id, { method: "PUT", body: { code }, keepalive: code.length < 60000 }).catch((e) => toast(e.message));
  const check = () => busy(checkButton, "Checking…", async () => {
    watch();
    ed.stopSaving();
    const code = ed.get();
    await api("code/" + ex.id, { method: "PUT", body: { code } });
    const res = await checkCode(ex, code);
    attempts++;
    out.hidden = false;
    out.replaceChildren();
    if (res.result.stage === "build") {
      printResult(out, res.result, { ed, explain: exam ? null : () => ask("Explain this error in simple words.") });
    } else {
      out.append(h("p", { class: "verdict " + (res.passed ? "ok" : "bad") }, res.passed ? "Correct. Every check passed." : "Not yet. Here is what to look at:"));
      out.append(h("ul", { class: "cases" }, res.cases.map((c) =>
        h("li", { class: c.passed ? "ok" : "" }, h("span", {}, (c.passed ? "Passed: " : "Failed: ") + c.name), !c.passed && c.detail && h("pre", {}, c.detail)))));
      focus.output = res.cases.map((c) => `${c.passed ? "PASS" : "FAIL"} ${c.name} ${c.detail}`).join("\n");
      if (!res.passed && !exam) out.append(h("button", { type: "button", class: "plain", onclick: () => ask("My code does not pass yet. Give me one hint.") }, "Ask the tutor for a hint"));
    }
    if (res.passed) passedNote.textContent = "Solved";
    onSummary(res.summary, res.passed);
  });
  const run = () => busy(runButton, "Running…", async () => {
    watch();
    const res = await runCode(ed.get(), { exercise: ex.id, tests: Boolean(ex.tested), input: ex.cases[0]?.input, args: ex.cases[0]?.args, files: ex.files });
    out.hidden = false;
    printResult(out, res, { ed, explain: exam ? null : () => ask("Explain this error in simple words.") });
  });
  const ed = editor(saved ?? ex.starter, { label: "Exercise: " + ex.title, onRun: check, onChange: save, onFocus: watch });
  const checkButton = h("button", { type: "button", class: "primary", onclick: check, title: "Ctrl+Enter" }, "Check");
  const runButton = h("button", { type: "button", onclick: run }, "Run");
  const hintButton = !exam && ex.hints.length > 0 && h("button", { type: "button", class: "plain", onclick: () => {
    hints.hidden = false;
    hints.append(h("li", {}, markdown(ex.hints[shown++])));
    if (shown === ex.hints.length) hintButton.disabled = true;
  } }, "Hint");
  const solveButton = !exam && h("button", { type: "button", class: "plain", onclick: () => {
    if (!revealed && !confirm(`Show the solution?\n\n${attempts < 2 ? "Try a hint first if you can. " : ""}You can still solve it afterwards, but it will not add XP.`)) return;
    busy(solveButton, "Loading…", async () => {
      const { code } = await api(`exercise/${ex.id}/solution`, { method: "POST", body: {} });
      revealed = true;
      extra.hidden = false;
      extra.replaceChildren(h("strong", {}, "One way to solve it"), snippet(code, "go"));
    });
  } }, "Solution");
  const resetButton = h("button", { type: "button", class: "plain", onclick: () => {
    if (!confirm("Replace your code with the starting code?")) return;
    busy(resetButton, "Reset", async () => {
      ed.set(ex.starter);
      ed.stopSaving();
      await api("code/" + ex.id, { method: "DELETE" });
      out.hidden = true;
    });
  } }, "Reset");

  return h("section", { class: "lab task", id: ex.id, "aria-label": "Exercise: " + ex.title },
    h("div", { class: "head" }, h("h3", {}, "Exercise: " + ex.title), markdown(ex.text)),
    hints, ed.el, ex.main && h("details", { class: "given" }, h("summary", {}, "The main.go that uses your code"), snippet(ex.main, "go")),
    ex.tested && h("details", { class: "given" }, h("summary", {}, "The code that your tests check"), snippet(ex.tested, "go")), fileList(ex.files),
    h("div", { class: "tools" }, checkButton, runButton, formatButton(ed), passedNote, h("span", { class: "gap" }), hintButton, solveButton, resetButton),
    out, extra);
}
