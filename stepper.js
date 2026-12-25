// Shows a program running one line at a time: the line that runs next, the
// calls that are open, and what is in memory.
import { h, codeLines, plural, toast } from "./util.js";
import { sources } from "./project.js";
import { stepCode, stepProject } from "./run.js";

const SVG = "http://www.w3.org/2000/svg";
const svg = (tag, props) => {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(props)) el.setAttribute(k, v);
  return el;
};

// openStepper builds and runs a program, then opens the window. It returns the
// result when the program could not be built, so the caller can show why.
export async function openStepper({ code, main = "", project, ...options }) {
  const res = await (project ? stepProject(project, options) : stepCode(code, options));
  if (res.stage === "build") return res;
  if (!res.steps.length) {
    toast(res.timedOut ? "The program ran too long to step through." : "This program did not run any of your lines.");
    return null;
  }
  if (project) show(res, sources(project).map((name) => ({ name, code: project[name] })), options);
  else show(res, [{ name: main ? "Your code" : "", code }, { name: "The main.go that uses it", code: main }], { ...options, helper: Boolean(main) });
  return null;
}

/* Reading a step */

const word = (enc, step) => {
  switch (enc[0]) {
    case "0": return "nil";
    case "r": return `${enc[1]} (${JSON.stringify(enc[2]).replace(/^"(.*)"$/, "'$1'")})`;
    case "q": return JSON.stringify(enc[1]) + (enc[2] ? "…" : "");
    case "f": return "a function";
    case "i": return word(enc[2], step);
    case "o": return enc[2] ? word(enc[2], step) : enc[1];
    case "t": return `${enc[1]}{${enc[2].map(([, v]) => word(v, step)).join(" ")}}`;
    case "a": return `[${enc[1][4].map((v) => word(v, step)).join(" ")}]`;
    case "s": return `a slice of ${plural(enc[3], "item")}`;
    case "p": {
      const o = step.h.find((x) => x.id === enc[1]);
      if (!o) return "a pointer";
      return o.k === "map" ? `a map with ${plural(o.n, "entry", "entries")}` : o.k === "chan" ? "a channel" : `a pointer to ${o.v[0] === "t" ? `a ${o.t}` : word(o.v, step)}`;
    }
    default: return enc[1];
  }
};

const frameOf = (step) => step.gs.find((g) => g.g === step.g)?.fr.at(-1);

// arraysIn finds the arrays that are written inside other values.
function arraysIn(step) {
  const all = [];
  const add = (a, home) => all.push({ start: a[0], size: a[1], type: a[2], items: a[3], home });
  const walk = (enc) => {
    if (!Array.isArray(enc)) return;
    if (enc[0] === "a") {
      if (enc[1][0]) add(enc[1]);
      enc[1][4].forEach(walk);
    } else if (enc[0] === "t") enc[2].forEach(([, v]) => walk(v));
    else if (enc[0] === "i") walk(enc[2]);
  };
  for (const g of step.gs) for (const f of g.fr) for (const v of [...f.v, ...(f.r ?? [])]) walk(v[2]);
  for (const v of step.gl) walk(v[2]);
  for (const o of step.h) {
    if (o.k === "array") {
      add(o.a, true);
      o.a[4].forEach(walk);
    } else if (o.k === "value") walk(o.v);
    else if (o.k === "map") o.e.flat().forEach(walk);
  }
  return all;
}

const arrayId = (a) => `m${a.start}.${a.type}`;
const homeOf = (arrays, [, at, type]) => arrays.find((a) => a.type === type && at >= a.start && at < a.start + a.size * a.items);
const objectId = (o) => (o.k === "array" ? `m${o.a[0]}.${o.a[2]}` : o.id);

// facts lists every value that can be seen, so two steps can be compared.
function facts(step) {
  const all = new Map();
  if (!step) return all;
  const set = (path, enc) => all.set(path, JSON.stringify(enc));
  for (const g of step.gs) for (const f of g.fr) for (const v of f.v) set(`${f.i}/${v[0]}`, v[2]);
  for (const v of step.gl) set(`g/${v[0]}`, v[2]);
  for (const o of step.h) {
    const id = objectId(o);
    set(id, "");
    if (o.k === "array") o.a[4].forEach((e, i) => set(`${id}/${i}`, e));
    else if (o.k === "map") o.e.forEach(([k, v]) => set(`${id}/${JSON.stringify(k)}`, v));
    else if (o.k === "value" && o.v[0] === "t") o.v[2].forEach(([name, v]) => set(`${id}/${name}`, v));
    else set(`${id}/`, o.v ?? [o.n]);
  }
  return all;
}

/* Drawing a step */

// painter draws values. was holds what the step before looked like.
function painter(step, was) {
  const arrays = arraysIn(step);
  const known = new Set(step.h.map(objectId));
  const windows = new Map(); // array id -> the slices that look at it
  const now = facts(step);
  const changed = (path) => Boolean(was) && was.get(path) !== now.get(path);

  const pointer = (to) => h("i", { class: "ptr", "data-to": to });
  const value = (enc) => {
    switch (enc[0]) {
      case "0": return h("span", { class: "nil" }, "nil");
      case "n": return h("span", { class: "hl-n" }, enc[1]);
      case "r": return h("span", { class: "hl-n" }, enc[1], h("small", {}, `'${enc[2]}'`));
      case "q": return h("span", { class: "text hl-s", title: enc[2] ? `${enc[2]} bytes` : undefined }, JSON.stringify(enc[1]).slice(0, enc[2] ? -1 : undefined), enc[2] && "…\"");
      case "f": return h("span", { class: "soft" }, "func");
      case "o": return h("span", {}, enc[2] && value(enc[2]), h("small", {}, enc[1]));
      case "i": return h("span", { class: "with-type" }, value(enc[2]), h("small", {}, enc[1]));
      case "p": return pointer(enc[1]);
      case "t": return h("span", { class: "fields" }, enc[2].map(([name, v]) => [h("span", { class: "key" }, name), h("span", {}, value(v))]));
      case "a": return cells(enc[1]);
      case "s": {
        const home = homeOf(arrays, enc);
        return h("span", { class: "slice" }, home && pointer(arrayId(home)), h("small", {}, `len ${enc[3]}`), h("small", {}, `cap ${enc[4]}`));
      }
      default: return h("span", {}, String(enc[1]));
    }
  };

  // cells draws an array, and under it one bar for each slice of it.
  const cells = ([start, , type, count, items], shared = false) => {
    const id = `m${start}.${type}`;
    const bars = (start && windows.get(id)) || [];
    return h("span", { class: "cells", "data-id": start ? id : undefined, style: `grid-template-columns: repeat(${Math.max(items.length, 1)}, auto)${count > items.length ? " auto" : ""}` },
      items.map((e, i) => h("span", { class: "index", style: `grid-area: 1 / ${i + 1}` }, String(i))),
      items.map((e, i) => {
        const covered = !shared || !bars.length || bars.some((b) => i >= b.from && i < b.from + b.len);
        return h("span", { class: `cell${changed(`${id}/${i}`) && was.has(id) ? " new" : ""}${covered ? "" : " spare"}`, style: `grid-area: 2 / ${i + 1}` }, value(e));
      }),
      count > items.length && h("span", { class: "more", style: `grid-area: 2 / ${items.length + 1}` }, `${count - items.length} more`),
      bars.map((b, row) => {
        const last = items.length + 1;
        const from = Math.min(b.from + 1, last);
        const len = Math.min(from + b.len, last);
        const cap = Math.min(from + b.cap, last);
        return [
          cap > len && h("span", { class: "window rest", style: `grid-area: ${row + 3} / ${len} / auto / ${cap}` }),
          len > from && h("span", { class: "window", style: `grid-area: ${row + 3} / ${from} / auto / ${len}` }, b.name),
          len === from && cap > from && h("span", { class: "window none", style: `grid-area: ${row + 3} / ${from} / auto / ${cap}` }, b.name),
        ];
      }));
  };

  const watch = (list) => {
    for (const [name, , enc] of list) {
      const home = enc[0] === "s" && homeOf(arrays, enc);
      if (!home) continue;
      const id = arrayId(home);
      const all = windows.get(id) ?? windows.set(id, []).get(id);
      const bar = { name: name.replace("^", ""), from: (enc[1] - home.start) / home.size, len: enc[3], cap: enc[4] };
      const same = all.find((b) => b.from === bar.from && b.len === bar.len && b.cap === bar.cap);
      if (same) same.name = same.name.split(", ").includes(bar.name) ? same.name : `${same.name}, ${bar.name}`;
      else if (all.length < 5) all.push(bar);
    }
  };
  for (const g of step.gs) for (const f of g.fr) watch(f.v);
  watch(step.gl);

  const row = (path, [name, id, enc, type]) => h("div", { class: "var" + (changed(path) ? " new" : ""), "data-id": id },
    h("span", { class: "name", title: type }, name.replace("^", ""), name.startsWith("^") && h("small", {}, "from outside")),
    h("span", { class: "is" }, value(enc)));

  const frame = (f, on) => h("section", { class: "frame" + (on ? " on" : "") },
    h("h3", {}, f.n),
    f.v.map((v) => row(`${f.i}/${v[0]}`, v)),
    !f.v.length && !f.r && h("p", { class: "none" }, "No variables yet"),
    f.r?.length > 0 && h("div", { class: "var back" }, h("span", { class: "name" }, "returns"),
      h("span", { class: "is" }, f.r.map((v) => value(v[2])))));

  const object = (o) => {
    const id = objectId(o);
    const fresh = was && !was.has(id) ? " fresh" : "";
    if (o.k === "array") return h("div", { class: "object bare" + fresh }, cells(o.a, true));
    const body = o.k === "map"
      ? h("span", { class: "fields map" }, o.e.map(([k, v]) => [h("span", { class: "key" }, value(k)), h("span", { class: changed(`${id}/${JSON.stringify(k)}`) && !fresh ? "new" : "" }, value(v))]),
        !o.n && h("span", { class: "none" }, "empty"), o.n > o.e.length && h("span", { class: "none" }, `${o.n - o.e.length} more`))
      : o.k === "chan"
        ? (o.c ? h("span", { class: "channel" }, Array.from({ length: Math.min(o.c, 16) }, (_, i) => h("i", { class: i < o.n ? "done" : "" }))) : h("span", { class: "none" }, "no buffer"))
        : o.v[0] === "t"
          ? h("span", { class: "fields" }, o.v[2].map(([name, v]) => [h("span", { class: "key" }, name), h("span", { class: changed(`${id}/${name}`) && !fresh ? "new" : "" }, value(v))]))
          : h("span", { class: changed(`${id}/`) && !fresh ? "new" : "" }, value(o.v));
    return h("div", { class: "object" + fresh, "data-id": id }, h("small", { class: "type" }, o.t), body);
  };

  return { frame, row, object, arrays, known };
}

// links lists what a value points at, in order.
function links(enc, arrays, out = []) {
  if (enc[0] === "p") out.push(enc[1]);
  else if (enc[0] === "s") {
    const home = homeOf(arrays, enc);
    if (home) out.push(arrayId(home));
  } else if (enc[0] === "i") links(enc[2], arrays, out);
  else if (enc[0] === "t") enc[2].forEach(([, v]) => links(v, arrays, out));
  else if (enc[0] === "a") enc[1][4].forEach((v) => links(v, arrays, out));
  return out;
}

// columns puts every object to the right of all that points at it, so a list
// runs to the right in one line and a tree grows to the right. Each object also
// remembers the first one that points at it.
function columns(step, arrays) {
  const objects = new Map(step.h.map((o) => [objectId(o), o]));
  const targets = (o) => {
    const all = o.k === "array" ? o.a[4] : o.k === "map" ? o.e.flat() : o.k === "value" ? [o.v] : [];
    return all.flatMap((v) => links(v, arrays)).filter((id) => objects.has(id));
  };
  const roots = [];
  const variables = [...step.gs.flatMap((g) => g.fr.flatMap((f) => [...f.v, ...(f.r ?? [])])), ...step.gl];
  for (const [, id, value] of variables) {
    objects.delete(id); // a pointer to a variable leads to the variable itself
    links(value, arrays, roots);
  }

  // First an order in which everything comes before what it points at. A
  // pointer back to something that is still open makes a circle and is left out.
  const state = new Map();
  const order = [];
  const next = new Map();
  const visit = (id) => {
    state.set(id, "open");
    const to = [];
    for (const t of targets(objects.get(id))) {
      if (state.get(t) === "open") continue;
      to.push(t);
      if (!state.has(t)) visit(t);
    }
    next.set(id, to);
    state.set(id, "done");
    order.unshift(id);
  };
  for (const id of roots) if (objects.has(id) && !state.has(id)) visit(id);

  const depth = new Map();
  const parent = new Map();
  for (const id of order) {
    const d = depth.get(id) ?? 0;
    depth.set(id, d);
    for (const t of next.get(id)) {
      if (!parent.has(t) || depth.get(t) < d + 1) parent.set(t, id);
      depth.set(t, Math.max(depth.get(t) ?? 0, d + 1));
    }
  }
  const cols = [];
  const seen = new Set();
  const place = (id) => {
    if (seen.has(id)) return;
    seen.add(id);
    (cols[depth.get(id)] ??= []).push({ o: objects.get(id), parent: parent.get(id) });
    next.get(id).forEach(place);
  };
  for (const id of roots) if (objects.has(id)) place(id);
  return cols.filter(Boolean);
}

// settle moves objects down until they are level with what points at them.
function settle(area) {
  const tops = new Map();
  for (const col of area.querySelectorAll(".column")) {
    let free = 0;
    for (const el of col.children) {
      const top = Math.max(free, tops.get(el.dataset.parent) ?? 0);
      el.style.marginTop = `${top - free}px`;
      tops.set(el.dataset.object, top);
      free = top + el.offsetHeight + 18;
    }
  }
}

// arrows draws a line from every pointer to what it points at.
function arrows(area) {
  area.querySelectorAll(".arrows").forEach((el) => el.remove());
  const box = area.getBoundingClientRect();
  const at = (r) => ({ left: r.left - box.left + area.scrollLeft, right: r.right - box.left + area.scrollLeft, top: r.top - box.top + area.scrollTop, height: r.height });
  // Arrows to the right go behind the boxes, so they never cross out a value.
  const [under, over] = ["under", "over"].map((name) => svg("svg", { class: "arrows " + name, width: 1, height: 1, "aria-hidden": "true" }));
  const targets = new Map();
  for (const el of area.querySelectorAll("[data-id]")) if (!targets.has(el.dataset.id)) targets.set(el.dataset.id, el);
  for (const dot of area.querySelectorAll(".ptr")) {
    const el = targets.get(dot.dataset.to);
    dot.classList.toggle("lost", !el);
    if (!el) continue;
    const a = at(dot.getBoundingClientRect());
    const b = at(el.getBoundingClientRect());
    const x1 = (a.left + a.right) / 2;
    const y1 = a.top + a.height / 2;
    const y2 = b.top + Math.min(b.height / 2, 22);
    const ahead = b.left > x1 + 12;
    let d;
    if (ahead) {
      const bend = Math.max(24, (b.left - x1) / 2);
      d = `M${x1} ${y1} C${x1 + bend} ${y1} ${b.left - bend} ${y2} ${b.left - 3} ${y2}`;
    } else {
      // Back to something on the left, or to a variable in the same column.
      const x = Math.max(a.right, b.right) + 26;
      d = `M${x1} ${y1} C${x} ${y1} ${x} ${y2} ${b.right + 3} ${y2}`;
    }
    const tip = ahead ? `M${b.left - 9} ${y2 - 5} L${b.left - 2} ${y2} L${b.left - 9} ${y2 + 5}` : `M${b.right + 9} ${y2 - 5} L${b.right + 2} ${y2} L${b.right + 9} ${y2 + 5}`;
    (ahead ? under : over).append(svg("path", { d }), svg("path", { d: tip }));
  }
  area.append(under, over);
}

/* The window */

function show(res, files, { input, args = [], ask, helper, opener }) {
  const { output } = res;
  const all = res.steps.map((step, n) => ({ ...step, n }));
  // An exercise brings its own main.go. Its lines can be left out.
  const own = all.filter((step) => frameOf(step).f === 0);
  const mixed = helper && own.length > 0 && own.length < all.length;
  let steps = mixed ? own : all;
  let end = steps.length;
  let at = 0;
  let timer = null;

  const code = h("div", { class: "code", tabindex: "0", role: "group", "aria-label": "The program" });
  const fileName = h("p", { class: "file soft" });
  const out = h("pre", { class: "printed", tabindex: "0", "aria-label": "Printed so far" });
  const say = h("p", { class: "say", "aria-live": "polite" });
  const area = h("div", { class: "area", tabindex: "0", role: "group", "aria-label": "Memory" });
  const slider = h("input", { type: "range", min: "0", max: String(end), value: "0", "aria-label": "Step" });
  const count = h("span", { class: "soft count-steps" });

  const error = output.filter((o) => o.fd === 2).map((o) => o.text).join("").match(/^(panic|fatal error): .*/m)?.[0] ?? "";
  const lines = files.map((f) => codeLines(f.code).map((line, i) => h("div", { class: "line", onclick: () => jump(i + 1) },
    h("button", { type: "button", tabindex: "-1", title: "Go to the next time this line runs", "aria-label": `Line ${i + 1}` }, String(i + 1)), h("code", {}, line))));
  let shownFile = -1;

  // jump goes to the next time a line runs, and starts again from the top.
  const jump = (line) => {
    for (let n = 1; n <= end; n++) {
      const i = (at + n) % end;
      const f = frameOf(steps[i]);
      if (steps[i].k === "line" && f?.l === line && f.f === shownFile) return go(i);
    }
    toast(`Line ${line} did not run.`);
  };

  const sentence = (step) => {
    if (!step) {
      if (res.limited) return `Stopped after ${all.length} steps. Try smaller numbers to see the end.`;
      if (res.timedOut) return "The program ran too long and was stopped.";
      if (error) return `The program stopped. ${error}`;
      return "The program is finished.";
    }
    const f = frameOf(step);
    const given = f.v.filter((v) => !v[0].startsWith("^"));
    switch (step.k) {
      case "call": return step.n === 0 && f.n === "main" ? "The program starts here." : `${f.n} is called${given.length ? ` with ${given.map((v) => `${v[0]} = ${word(v[2], step)}`).join(", ")}` : ""}.`;
      case "return": return `${f.n} returns ${f.r.map((v) => word(v[2], step)).join(", ")}.`;
      case "panic": return `${f.n} stops here. ${error || "There was a panic."}`;
      default: return `Line ${f.l} runs next.`;
    }
  };

  function go(i) {
    at = Math.max(0, Math.min(end, i));
    const step = steps[Math.min(at, end - 1)];
    const f = frameOf(step);
    if (f.f !== shownFile) {
      shownFile = f.f;
      code.replaceChildren(...lines[f.f]);
      fileName.textContent = files[f.f].name;
      fileName.hidden = !files[f.f].name;
    }
    // A line further out waits for a call to come back.
    const waiting = new Set(step.gs.find((g) => g.g === step.g).fr.slice(0, -1).filter((x) => x.f === f.f).map((x) => x.l));
    lines[f.f].forEach((el, n) => {
      el.className = "line" + (n + 1 === f.l && at < end ? ` here ${step.k}` : waiting.has(n + 1) && at < end ? " waiting" : "");
    });
    const here = lines[f.f][f.l - 1];
    if (here) {
      const top = here.offsetTop - code.offsetTop;
      if (top < code.scrollTop + 40 || top > code.scrollTop + code.clientHeight - 70) code.scrollTop = top - code.clientHeight / 2;
    }

    const paint = painter(step, at > 0 && at < end ? facts(steps[at - 1]) : null);
    const several = step.gs.length > 1;
    const calls = h("div", { class: "calls" },
      step.gl.length > 0 && h("section", { class: "frame" }, h("h3", {}, "Package variables"), step.gl.map((v) => paint.row(`g/${v[0]}`, v))),
      step.gs.map((g) => [
        several && h("p", { class: "goroutine" }, g.g === step.g ? "Running now" : "Another goroutine"),
        g.fr.map((x, n) => [n === 2 && g.hidden > 0 && h("p", { class: "goroutine" }, `${plural(g.hidden, "more call")} not shown`), paint.frame(x, x === f)]),
      ]));
    const heap = columns(step, paint.arrays).map((col) => h("div", { class: "column" }, col.map(({ o, parent }) => {
      const el = paint.object(o);
      el.dataset.object = objectId(o);
      if (parent) el.dataset.parent = parent;
      return el;
    })));
    const { scrollLeft, scrollTop } = area;
    area.replaceChildren(calls, ...heap);
    settle(area);
    area.scrollTo(scrollLeft, scrollTop);
    calls.querySelector(".on")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    arrows(area);

    out.replaceChildren(...output.filter((o) => at === end || o.at <= step.n).map((o) => (o.fd === 2 ? h("span", { class: "err" }, o.text) : o.text)));
    out.scrollTop = out.scrollHeight;
    if (!out.textContent) out.replaceChildren(h("span", { class: "soft" }, "Nothing printed yet"));
    say.textContent = sentence(at < end ? steps[at] : null);
    say.classList.toggle("bad", at < end ? step.k === "panic" : Boolean(error || res.timedOut));
    slider.value = String(at);
    slider.setAttribute("aria-valuetext", at < end ? `Step ${at + 1} of ${end}` : "The end");
    count.textContent = at < end ? `Step ${at + 1} of ${end}` : "The end";
    back.disabled = at === 0;
    next.disabled = at === end;
    if (at === end) stop();
  }

  const stop = () => {
    clearInterval(timer);
    timer = null;
    play.textContent = "Play";
  };
  const toggle = () => {
    if (timer) return stop();
    if (at === end) go(0);
    play.textContent = "Pause";
    timer = setInterval(() => go(at + 1), Number(speed.value));
  };
  const move = (by) => { stop(); go(at + by); };

  const back = h("button", { type: "button", onclick: () => move(-1) }, "Back");
  const next = h("button", { type: "button", class: "primary", onclick: () => move(1) }, "Next");
  const play = h("button", { type: "button", onclick: toggle }, "Play");
  const speed = h("select", { "aria-label": "Speed", onchange: () => { if (timer) { stop(); toggle(); } } },
    h("option", { value: "1400" }, "Slow"), h("option", { value: "700", selected: true }, "Normal"), h("option", { value: "250" }, "Fast"));
  slider.addEventListener("input", () => { stop(); go(Number(slider.value)); });

  const only = mixed && h("label", { class: "only" }, h("input", { type: "checkbox", checked: true, onchange: (e) => {
    stop();
    const here = at < end ? steps[at].n : all.length;
    steps = e.target.checked ? own : all;
    end = steps.length;
    slider.max = String(end);
    const near = steps.findIndex((step) => step.n >= here);
    go(near < 0 ? end : near);
  } }), "Only my code");
  const given = [args.length && `Arguments: ${args.map((a) => (a ? a : '""')).join(" ")}`, input && `Input: ${input.trim().replaceAll("\n", " ⏎ ")}`].filter(Boolean).join("   ");
  const dialog = h("dialog", { id: "stepper", "aria-labelledby": "stepper-title" },
    h("header", {}, h("h2", { id: "stepper-title" }, "Step through"), say, h("button", { type: "button", class: "plain", onclick: () => dialog.close() }, "Close")),
    h("div", { class: "left" }, fileName, code, h("div", { class: "print-box" }, given && h("p", { class: "soft given-to" }, given), h("h3", {}, "Output"), out)),
    area,
    h("footer", {}, back, next, play, speed, slider, count, only,
      ask && h("button", { type: "button", class: "plain", onclick: () => {
        const step = steps[Math.min(at, end - 1)];
        const f = frameOf(step);
        dialog.close();
        ask(`I am stepping through my program. ${sentence(at < end ? steps[at] : null)} In ${f.n}: ${f.v.map((v) => `${v[0].replace("^", "")} = ${word(v[2], step)}`).join(", ") || "no variables"}. Explain what happens at this line in simple words.`);
      } }, "Ask the tutor")));

  dialog.addEventListener("keydown", (e) => {
    if (e.target === speed || e.target.type === "checkbox" || e.ctrlKey || e.metaKey || e.altKey) return;
    const keys = { ArrowRight: 1, ArrowLeft: -1 };
    if (e.key in keys) move(keys[e.key]);
    else if (e.key === "Home") move(-end - 1);
    else if (e.key === "End") move(end + 1);
    else return;
    e.preventDefault();
  });
  const watcher = new ResizeObserver(() => arrows(area));
  const leave = () => dialog.close();
  dialog.addEventListener("close", () => {
    stop();
    watcher.disconnect();
    removeEventListener("hashchange", leave);
    dialog.remove();
    // The button was turned off while the program was prepared, so the browser
    // does not know where to go back to.
    opener?.focus({ preventScroll: true });
  });
  addEventListener("hashchange", leave);
  document.body.append(dialog);
  dialog.showModal();
  watcher.observe(area);
  go(0);
  next.focus();
}
