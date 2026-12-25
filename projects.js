// Projects: programs with many files and packages, their tests, and the audit
// of the Reboot projects.
import { h, fill, api, toast, markdown, inline, plural } from "./util.js";
import { busy, editor, focus, printResult } from "./lab.js";
import { prepareProject, runProject, runWasm } from "./run.js";
import { howLong, quoteArgs, readBenchmarks, readTests, splitArgs } from "./grade.js";
import { judge } from "./audit.js";
import { openStepper } from "./stepper.js";
import { MAX_BYTES, benchmarkFolders, checkFiles, cleanName, dataFiles, dirOf, moduleOf, nameProblem, newId, programs, sources, testFolders, zip } from "./project.js";

const HELLO = 'package main\n\nimport "fmt"\n\nfunc main() {\n\tfmt.Println("Hello")\n}\n';
const EMPTY = "package main\n\nfunc main() {\n}\n";

const gone = (ms) => {
  if (!ms) return "";
  const days = Math.floor((Date.now() - ms) / 86_400_000);
  return days < 1 ? "changed today" : days === 1 ? "changed yesterday" : `changed ${days} days ago`;
};

// startAudit makes an empty project with the files and the checks of an audit.
async function startAudit(a, taken) {
  const audit = await api("audit/" + a.id);
  const files = { "go.mod": `module ${a.id}\n\ngo 1.22\n`, ...audit.files };
  for (const dir of new Set(audit.checks.map((c) => c.program))) files[dir ? dir + "/main.go" : "main.go"] = EMPTY;
  const id = newId(a.title, taken);
  await api("project/" + id, { method: "PUT", body: { name: a.title, audit: a.id, files } });
  location.hash = "#/project/" + id;
}

// auditsOf is shown at the end of a lesson about a Reboot project.
export async function auditsOf(lesson) {
  const { projects, audits } = await api("projects").catch(() => ({ projects: [], audits: [] }));
  const mine = audits.filter((a) => a.lesson === lesson);
  if (!mine.length) return null;
  return h("section", { class: "audits" }, h("h2", {}, "Now the whole project"),
    h("p", { class: "soft" }, "Write it with your own files, and check it the way the audit does."),
    h("ul", {}, mine.map((a) => {
      const own = projects.find((p) => p.audit === a.id);
      return h("li", {}, h("div", {}, h("strong", {}, a.title), h("span", {}, a.summary), h("small", {}, plural(a.checks, "check"))),
        own ? h("a", { class: "button", href: "#/project/" + own.id }, "Open yours")
          : h("button", { type: "button", onclick: (e) => busy(e.target, "Starting…", () => startAudit(a, projects.map((p) => p.id))) }, "Start"));
    })));
}

/* The list of projects */

export async function projectsPage() {
  const { projects, audits } = await api("projects");
  const taken = projects.map((p) => p.id);

  const create = async (name, files, audit = "") => {
    try {
      const id = newId(name, taken);
      checkFiles(files);
      await api("project/" + id, { method: "PUT", body: { name, audit, files } });
      location.hash = "#/project/" + id;
    } catch (err) {
      toast(err.message);
    }
  };

  const name = h("input", { type: "text", id: "project-name", maxlength: "60", placeholder: "For example: quad checker", autocomplete: "off" });
  const picker = h("input", { type: "file", webkitdirectory: true, hidden: true, onchange: async () => {
    const { files, skipped } = await readFiles([...picker.files], true);
    const top = picker.files[0]?.webkitRelativePath.split("/")[0] ?? "My project";
    if (!Object.keys(files).length) return toast("There are no files in that folder that can be used here.");
    if (skipped) toast(`${plural(skipped, "file")} left out: pictures, hidden files and large files.`);
    await create(top, files, audits.some((a) => a.id === top) ? top : "");
  } });

  return h("div", { class: "page" }, h("h1", {}, "Projects"),
    h("p", { class: "lead" }, "Programs with as many files and packages as you need. Run them, test them, and check them the way the audit does."),
    projects.length > 0 && h("ul", { class: "project-list" }, projects.map((p) => h("li", {}, h("a", { href: "#/project/" + p.id },
      h("strong", {}, p.name), h("small", {}, [p.audit && "with the audit", gone(p.changed)].filter(Boolean).join(", ")))))),
    h("section", { class: "panel" }, h("h2", {}, "A new project"),
      h("form", { onsubmit: (e) => { e.preventDefault(); const n = cleanName(name.value); create(n, { "go.mod": `module ${newId(n, [])}\n\ngo 1.22\n`, "main.go": HELLO }); } },
        h("label", { for: "project-name" }, "Name"), h("div", { class: "row" }, name, h("button", { type: "submit", class: "primary" }, "Create"),
          h("button", { type: "button", onclick: () => picker.click() }, "Bring a folder"), picker))),
    h("section", { class: "audits" }, h("h2", {}, "Reboot projects with their audit"),
      h("p", { class: "soft" }, "Each one starts empty, with the files that the subject gives. The checks follow the official audit."),
      h("ul", {}, audits.map((a) => h("li", {}, h("div", {}, h("strong", {}, a.title), h("span", {}, a.summary),
        h("small", {}, plural(a.checks, "check"), " · ", h("a", { href: "#/lesson/" + a.lesson }, "the lesson"))),
        h("button", { type: "button", onclick: (e) => busy(e.target, "Starting…", () => startAudit(a, taken)) }, "Start"))))));
}

// readFiles turns chosen files into text. Others are counted and left out.
async function readFiles(list, folder) {
  const files = {};
  let skipped = 0;
  let size = 0;
  for (const f of list) {
    const name = folder ? f.webkitRelativePath.split("/").slice(1).join("/") : f.name;
    if (nameProblem(name) || size + f.size > MAX_BYTES) {
      skipped++;
      continue;
    }
    try {
      files[name] = new TextDecoder("utf-8", { fatal: true }).decode(await f.arrayBuffer()).replaceAll("\r\n", "\n");
      size += f.size;
    } catch {
      skipped++;
    }
  }
  return { files, skipped };
}

/* One project */

export async function projectPage(id, { ask }) {
  const project = await api("project/" + id);
  const audit = project.audit ? await api("audit/" + project.audit).catch(() => null) : null;
  const { files } = project;
  const removed = new Set();
  const changed = new Set(); // the files that were changed here and are not saved yet
  let deleted = false;
  const editors = new Map();
  let open = files["main.go"] !== undefined ? "main.go" : sources(files)[0] ?? Object.keys(files)[0] ?? "";
  let given = null; // the files of the check that is being tried

  /* Saving */

  const saved = h("span", { class: "soft saved", role: "status" });
  let timer = null;
  let saving = Promise.resolve();
  const saveNow = () => {
    clearTimeout(timer);
    timer = null;
    if (deleted) return saving;
    // Only what was changed here is written, so work in another editor or
    // another tab stays as it is.
    const body = { name: project.name, audit: project.audit, files: { ...files }, changed: [...changed], removed: [...removed] };
    changed.clear();
    removed.clear();
    saving = saving.then(async () => {
      try {
        checkFiles(body.files);
        await api("project/" + id, { method: "PUT", body, keepalive: JSON.stringify(body).length < 60000 });
        if (!timer) saved.textContent = "Saved";
      } catch (err) {
        for (const n of body.changed) if (files[n] !== undefined) changed.add(n);
        for (const n of body.removed) if (files[n] === undefined) removed.add(n);
        saved.textContent = "Not saved";
        toast(err.message);
      }
    });
    return saving;
  };
  const save = (name) => {
    if (name) {
      changed.add(name);
      removed.delete(name);
    }
    saved.textContent = "";
    clearTimeout(timer);
    timer = setTimeout(saveNow, 700);
  };
  // look brings in what changed elsewhere: in an editor on this computer, in
  // another tab, or on another device.
  const look = async () => {
    if (deleted || timer) return;
    await saving;
    const news = await api("project/" + id).catch(() => null);
    if (!news || timer || deleted) return;
    let count = 0;
    for (const [n, text] of Object.entries(news.files)) {
      if (files[n] === text || changed.has(n) || removed.has(n)) continue;
      files[n] = text;
      if (editors.has(n)) {
        editors.get(n).set(text);
        editors.get(n).stopSaving();
      }
      count++;
    }
    for (const n of Object.keys(files)) {
      if (news.files[n] !== undefined || changed.has(n)) continue;
      editors.get(n)?.stopSaving();
      editors.delete(n);
      delete files[n];
      count++;
    }
    if (!count) return;
    toast(`${plural(count, "file")} changed outside this page, and ${count === 1 ? "is" : "are"} up to date here.`);
    show(files[open] !== undefined ? open : Object.keys(files).sort()[0] ?? "");
    drawPrograms();
  };
  const leave = () => {
    keep();
    if (timer) saveNow();
    stopped = true;
    halt?.abort();
    removeEventListener("hashchange", leave);
    removeEventListener("focus", look);
    document.removeEventListener("visibilitychange", hide);
  };
  const hide = () => {
    if (!document.hidden) return;
    keep();
    if (timer) saveNow();
  };
  addEventListener("hashchange", leave);
  addEventListener("focus", look);
  document.addEventListener("visibilitychange", hide);

  /* Files and editors */

  const list = h("ul", { class: "files" });
  const space = h("div", { class: "space" });
  const title = h("strong", { class: "open-name" });

  const editorOf = (name) => {
    if (!editors.has(name)) {
      editors.set(name, editor(files[name], {
        label: name, plain: !name.endsWith(".go"), onRun: () => run(), onFocus: () => watch(),
        onChange: (text) => {
          if (files[name] === undefined || files[name] === text) return;
          files[name] = text;
          save(name);
          if (/^\s*package\s/m.test(text)) drawPrograms();
        },
      }));
    }
    return editors.get(name);
  };
  // keep takes what is in the editors, also what was typed a moment ago.
  const keep = () => {
    for (const [name, ed] of editors) {
      if (files[name] === undefined) continue;
      ed.stopSaving();
      const text = ed.get();
      if (files[name] !== text) {
        files[name] = text;
        save(name);
      }
    }
  };
  const show = (name) => {
    open = name;
    title.textContent = name || "No file is open";
    space.replaceChildren(...(name ? [editorOf(name).el] : [h("p", { class: "soft" }, "Add a file to begin.")]));
    drawFiles();
  };
  const watch = () => Object.assign(focus, { task: `A project called ${project.name}. The open file is ${open}.`, code: () => (open ? editorOf(open).get() : ""), output: "" });

  function drawFiles() {
    let folder = "";
    list.replaceChildren(...Object.keys(files).sort((a, b) => dirOf(a).localeCompare(dirOf(b)) || a.localeCompare(b)).flatMap((n) => {
      const d = dirOf(n);
      const head = d !== folder && h("li", { class: "folder" }, d + "/");
      folder = d;
      return [head, h("li", {}, h("button", { type: "button", class: "file-button", "aria-current": n === open ? "true" : undefined, onclick: () => show(n) }, n.slice(d ? d.length + 1 : 0)))].filter(Boolean);
    }));
  }

  const ownNames = () => ({ names: Object.keys(files), module: moduleOf(files) });
  // What printResult needs to know about an editor, for a set of files.
  const ed = {
    get: (name) => files[name ?? open] ?? "",
    goTo: (line, name) => {
      if (files[name] === undefined) return;
      show(name);
      editorOf(name).goTo(line);
    },
    project: ownNames,
  };

  const askName = (question, value) => {
    const name = prompt(question, value)?.trim();
    if (!name) return "";
    const problem = nameProblem(name) || (files[name] !== undefined && "There is a file with that name.")
      || (Object.keys(files).some((n) => n.startsWith(name + "/") || name.startsWith(n + "/")) && "A file and a folder cannot have the same name.");
    if (problem) {
      toast(problem);
      return "";
    }
    return name;
  };
  const add = () => {
    const name = askName("Name of the new file. Use / for a folder, for example: banner/banner.go", dirOf(open) ? dirOf(open) + "/" : "");
    if (!name) return;
    const near = Object.keys(files).find((n) => n.endsWith(".go") && dirOf(n) === dirOf(name));
    const pack = (near && /^\s*package\s+(\w+)/m.exec(files[near])?.[1]) || (dirOf(name) ? dirOf(name).split("/").at(-1).replace(/\W/g, "") : "main");
    files[name] = name.endsWith("_test.go") ? `package ${pack}\n\nimport "testing"\n\nfunc TestSomething(t *testing.T) {\n}\n` : name.endsWith(".go") ? `package ${pack}\n` : "";
    save(name);
    show(name);
    drawPrograms();
    editorOf(name).goTo(files[name].split("\n").length);
  };
  const drop = (name) => {
    editors.get(name)?.stopSaving();
    editors.delete(name);
    delete files[name];
    changed.delete(name);
    removed.add(name);
  };
  const rename = () => {
    if (!open) return;
    keep();
    const name = askName("New name", open);
    if (!name) return;
    const text = files[open];
    drop(open);
    files[name] = text;
    save(name);
    show(name);
    drawPrograms();
  };
  const remove = () => {
    if (!open || !confirm(`Delete ${open}?`)) return;
    drop(open);
    save();
    show(files["main.go"] !== undefined ? "main.go" : Object.keys(files).sort()[0] ?? "");
    drawPrograms();
  };
  const upload = h("input", { type: "file", multiple: true, hidden: true, onchange: async () => {
    const { files: more, skipped } = await readFiles([...upload.files], false);
    upload.value = "";
    const known = Object.keys(more).filter((n) => files[n] !== undefined);
    if (known.length && !confirm(`Replace ${known.join(", ")}?`)) return;
    try {
      checkFiles({ ...files, ...more });
    } catch (err) {
      return toast(err.message);
    }
    for (const [n, text] of Object.entries(more)) {
      editors.get(n)?.stopSaving();
      editors.delete(n);
      files[n] = text;
      save(n);
    }
    if (skipped) toast(`${plural(skipped, "file")} left out: only text files can be used here.`);
    show(Object.keys(more)[0] ?? open);
    drawPrograms();
  } });

  /* Running */

  const out = h("div", { class: "out", hidden: true, "aria-live": "polite" });
  const args = h("input", { type: "text", "aria-label": "Program arguments", placeholder: "Arguments, for example: sample.txt result.txt", autocomplete: "off", spellcheck: "false" });
  const stdin = h("textarea", { rows: 2, "aria-label": "Program input", placeholder: "What the program reads, one line at a time" });
  const extra = h("p", { class: "soft extra", hidden: true });
  const which = h("select", { "aria-label": "Program" });
  const whichBox = h("label", { class: "which" }, "Program", which);
  function drawPrograms() {
    const all = programs(files);
    const now = which.value;
    which.replaceChildren(...all.map((d) => h("option", { value: d }, d || "main")));
    if (all.includes(now)) which.value = now;
    whichBox.hidden = all.length < 2;
    testButton.hidden = !testFolders(files).length;
    benchButton.hidden = !benchmarkFolders(files).length;
  }
  const tryOut = (check) => {
    given = check && Object.keys(check.files).length ? check : null;
    extra.hidden = !given;
    if (!given) return extra.replaceChildren();
    extra.replaceChildren(`With the files of the check “${given.name}”: ${Object.keys(given.files).join(", ")}. `,
      h("button", { type: "button", class: "link", onclick: () => tryOut(null) }, "Leave them out"));
  };
  const setting = () => ({ dir: which.value, args: splitArgs(args.value), input: stdin.value, extra: { ...audit?.files, ...dataFiles(files), ...given?.files } });
  const print = (res) => {
    out.hidden = false;
    printResult(out, res, { ed, explain: () => ask("Explain this error in simple words.") });
    for (const [name, text] of Object.entries(res.files ?? {})) {
      if (text === null || files[name] === text || nameProblem(name)) continue;
      out.append(h("button", { type: "button", class: "plain", onclick: (e) => {
        editors.get(name)?.stopSaving();
        editors.delete(name);
        files[name] = text;
        save(name);
        if (open === name) show(name);
        else drawFiles();
        e.target.remove();
      } }, `Keep ${name} in the project`));
    }
  };
  const run = () => busy(runButton, "Running…", async () => {
    keep();
    watch();
    print(await runProject(files, setting()));
  });
  const runButton = h("button", { type: "button", class: "primary", onclick: run, title: "Ctrl+Enter" }, "Run");
  const stepButton = h("button", { type: "button", title: "See the program run one line at a time", onclick: () => busy(stepButton, "Preparing…", async () => {
    keep();
    watch();
    const problem = await openStepper({ project: files, ...setting(), ask, opener: stepButton });
    if (problem) print(problem);
  }) }, "Step through");
  const testButton = h("button", { type: "button", onclick: () => busy(testButton, "Testing…", async () => {
    keep();
    watch();
    out.hidden = false;
    out.replaceChildren();
    let text = "";
    for (const dir of testFolders(files)) {
      const res = await runProject(files, { dir, test: true });
      if (res.stage === "build") return print(res);
      const cases = readTests(res.stdout);
      const bad = cases.filter((c) => !c.passed).length;
      out.append(h("p", { class: "verdict " + (bad || res.exitCode ? "bad" : "ok") }, `${dir || "main"}: ${cases.length - bad} of ${plural(cases.length, "test")} passed`),
        h("ul", { class: "cases" }, cases.map((c) => h("li", { class: c.passed ? "ok" : "" }, h("span", {}, c.name), !c.passed && c.detail && h("pre", {}, c.detail)))));
      if (res.exitCode && !bad) out.append(h("pre", { class: "err" }, (res.stdout + res.stderr).trim().slice(-4000)));
      text += res.stdout + res.stderr;
    }
    focus.output = text;
  }) }, "Test");
  const benchButton = h("button", { type: "button", title: "Run the functions that start with Benchmark", onclick: () => busy(benchButton, "Measuring…", async () => {
    keep();
    watch();
    out.hidden = false;
    out.replaceChildren();
    focus.output = "";
    for (const dir of benchmarkFolders(files)) {
      const res = await runProject(files, { dir, bench: true });
      if (res.stage === "build") return print(res);
      focus.output += res.stdout + res.stderr;
      const all = readBenchmarks(res.stdout);
      out.append(h("h3", { class: "bench-title" }, dir || "main"));
      if (all.length) {
        out.append(h("ul", { class: "bench" }, all.map((b) => h("li", {},
          h("span", { class: "bench-name" }, b.name), h("strong", {}, howLong(b.time)),
          h("i", { style: `width: ${Math.max(1, (b.time / all.at(-1).time) * 100)}%` }),
          h("small", {}, [b === all[0] ? all.length > 1 && "the fastest" : `${(b.time / all[0].time).toFixed(1)} times as long`,
            b.allocs ? `${plural(b.allocs, "allocation")}, ${b.bytes} bytes` : "no allocations"].filter(Boolean).join(", "))))));
      }
      if (res.timedOut) out.append(h("p", { class: "status bad" }, "This took longer than a minute and was stopped."));
      else if (res.exitCode || !all.length) out.append(h("pre", { class: "err" }, (res.stdout + res.stderr).trim().slice(-4000)));
    }
    out.append(h("p", { class: "status" }, "Each time is for one round. Programs are slower in the browser than on your computer, so compare the numbers with each other."));
  }) }, "Benchmark");
  const formatButton = h("button", { type: "button", class: "plain", onclick: () => busy(formatButton, "Formatting…", async () => {
    if (!open.endsWith(".go")) return toast("Only Go files can be formatted.");
    const { code } = await api("format", { method: "POST", body: { code: editorOf(open).get() } });
    editorOf(open).set(code);
  }) }, "Format");

  /* The audit */

  const checks = h("ul", { class: "cases audit-list" });
  const score = h("p", { class: "verdict", role: "status" });
  const draw = (results) => checks.replaceChildren(...audit.checks.map((c, i) => {
    const r = results[i];
    return h("li", { class: r === "" ? "ok" : r === undefined ? "unknown" : "" }, h("span", {}, c.program && !c.name.startsWith(c.program) ? `${c.program}: ` : "", c.name),
      r && h("pre", {}, r),
      r && h("button", { type: "button", class: "plain", onclick: () => {
        args.value = quoteArgs(c.args);
        stdin.value = c.input;
        if (c.program && [...which.options].some((o) => o.value === c.program)) which.value = c.program;
        tryOut(c);
        args.scrollIntoView({ block: "center", behavior: "smooth" });
        runButton.focus({ preventScroll: true });
      } }, "Try it"));
  }));
  let stopped = false;
  let halt = null; // stops the check that is running
  const stopButton = h("button", { type: "button", hidden: true, onclick: () => {
    stopped = true;
    stopButton.disabled = true;
    halt?.abort();
  } }, "Stop");
  const auditButton = audit && h("button", { type: "button", class: "primary", onclick: () => busy(auditButton, "Checking…", async () => {
    keep();
    watch();
    stopped = false;
    stopButton.hidden = false;
    stopButton.disabled = false;
    const results = [];
    draw(results);
    score.className = "verdict";
    const built = new Map();
    for (const [i, c] of audit.checks.entries()) {
      if (stopped) break;
      score.textContent = `Checking ${i + 1} of ${audit.checks.length}…`;
      if (!built.has(c.program)) built.set(c.program, await prepareProject(files, { dir: c.program }).catch((err) => ({ stderr: err.message, diagnostics: [] })));
      const program = built.get(c.program);
      if (stopped) break;
      halt = new AbortController();
      if (program.wasm) results[i] = judge(c, await runWasm(program.wasm, { args: c.args, input: c.input, files: { ...audit.files, ...dataFiles(files), ...c.files }, limit: c.limit * 1000, signal: halt.signal }));
      else results[i] = `The program could not be built.\n${program.stderr.split("\n").slice(0, 3).join("\n")}`;
      if (stopped) results.length = i; // this one did not get to finish
      draw(results);
    }
    stopButton.hidden = true;
    const good = results.filter((r) => r === "").length;
    score.textContent = stopped ? (results.length ? `Stopped after ${plural(results.length, "check")}. ${good} passed.` : "Stopped before the first check was done.") : good === results.length ? "Every check passed. This part of the audit is ready." : `${good} of ${results.length} checks passed.`;
    score.classList.add(good === results.length && !stopped ? "ok" : "bad");
    focus.output = audit.checks.map((c, i) => `${results[i] === "" ? "PASS" : results[i] === undefined ? "NOT RUN" : "FAIL"} ${c.name} ${results[i] ?? ""}`).join("\n");
  }) }, "Run the audit");
  if (audit) draw([]);

  /* The page */

  const name = h("input", { type: "text", class: "project-name", value: project.name, maxlength: "60", "aria-label": "Name of the project", onchange: () => {
    project.name = cleanName(name.value);
    name.value = project.name;
    save();
  } });
  const download = () => {
    keep();
    const url = URL.createObjectURL(zip(id, files));
    h("a", { href: url, download: id + ".zip" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  const destroy = async () => {
    if (!confirm(`Delete the project ${project.name} and all its files? This cannot be undone.`)) return;
    deleted = true;
    clearTimeout(timer);
    timer = null;
    for (const e of editors.values()) e.stopSaving();
    await saving;
    try {
      await api("project/" + id, { method: "DELETE" });
      location.hash = "#/projects";
    } catch (err) {
      deleted = false;
      toast(err.message);
    }
  };

  drawPrograms();
  show(open);
  return h("div", { class: "page project" },
    h("h1", { class: "hidden-title" }, project.name),
    h("div", { class: "project-head" }, h("a", { href: "#/projects" }, "Projects"), name, saved,
      h("button", { type: "button", onclick: download }, "Download"), h("button", { type: "button", class: "plain", onclick: destroy }, "Delete")),
    h("div", { class: "workbench" },
      h("nav", { class: "shelf", "aria-label": "Files" }, list,
        h("button", { type: "button", class: "plain", onclick: add }, "New file"),
        h("button", { type: "button", class: "plain", onclick: () => upload.click() }, "Add from computer"), upload),
      h("div", { class: "lab" }, h("div", { class: "open-file" }, title, h("span", { class: "gap" }),
        h("button", { type: "button", class: "plain", onclick: rename }, "Rename"), h("button", { type: "button", class: "plain", onclick: remove }, "Delete file")),
        space,
        h("div", { class: "settings" }, whichBox, h("label", { class: "given" }, "Arguments", args), h("label", { class: "given" }, "Input", stdin), extra),
        h("div", { class: "tools" }, runButton, stepButton, testButton, benchButton, formatButton), out)),
    audit && h("section", { class: "panel audit" }, h("h2", {}, "The audit"), markdown(audit.text),
      h("p", { class: "soft" }, ...inline("These are the parts of the audit that a program can check. An auditor also reads your code and asks you to explain it. The lesson is "), h("a", { href: "#/lesson/" + audit.lesson }, "here"), "."),
      h("div", { class: "row" }, auditButton, stopButton, score), checks));
}
