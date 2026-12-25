// Pages and navigation.
import { h, fill, api, toast, notice, markdown, inline, plural, snippet, local } from "./util.js";
import { lab, task } from "./lab.js";
import { auditsOf, projectPage, projectsPage } from "./projects.js";
import { struggles } from "./progress.js";
import { ask, toggleTutor, setLesson, setExam } from "./tutor.js";
import { STATIC } from "./mode.js";

// The compiler worker of the public website says when it downloads the compiler.
document.addEventListener("learn-go-notice", (e) => notice(e.detail));

const main = document.getElementById("main");
let state = null;

const allLessons = () => state.modules.flatMap((m) => m.lessons);
const isDone = (id) => Boolean(state.progress.lessons[id]?.done);
const nextLesson = () => allLessons().find((l) => !isDone(l.id));

async function loadState() {
  state = await api("state");
  if (STATIC) state.account = await api("account").catch(() => null);
  if (state.notice) notice(state.notice);
  else if (!state.canRun) notice("Go 1.27 or newer is not installed, so programs cannot run. Install it from go.dev/dl, then restart Learn Go.");
}

function setSummary(summary) {
  const before = state.summary;
  state.summary = summary;
  const up = levelOf(summary.xp);
  if (up.n > levelOf(before.xp).n) toast(`Level ${up.n}: ${up.name}`);
  if (before.today < before.goal && summary.today >= summary.goal) toast("You reached today's goal.");
  drawTop();
}

// icon draws a small line icon from SVG path data.
function icon(d) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "icon");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", d);
  svg.append(path);
  return svg;
}
const ICONS = {
  search: "M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13Zm4.75 11.25L20 20",
  menu: "M4 7h16M4 12h16M4 17h16",
};

function drawTop() {
  const here = location.hash || "#/";
  const link = (href, text, extra) => h("a", { href, "aria-current": (href === "#/" ? here === href || here.startsWith("#/lesson/") : here === href || (href === "#/projects" && here.startsWith("#/project/"))) ? "page" : undefined }, text, extra);
  const due = state?.summary.due || 0;
  const a = STATIC && state?.account?.available ? state.account : null;
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const trigger = a?.signedIn
    ? h("button", { type: "button", class: "who", popovertarget: "menu", "aria-label": `Menu for ${a.username}` },
      h("span", { class: "avatar small", "aria-hidden": "true" }, a.username.slice(0, 1).toUpperCase()),
      (a.locked || a.error) && h("span", { class: "unsaved", "aria-hidden": "true" }))
    : h("button", { type: "button", class: "plain icon-button", popovertarget: "menu", "aria-label": "Menu" }, icon(ICONS.menu));
  document.getElementById("top").replaceChildren(h("div", { class: "bar" },
    h("a", { class: "brand", href: "#/" }, h("img", { src: "icon.svg", alt: "" }), "Learn Go"),
    h("nav", { "aria-label": "Main" }, link("#/", "Course"), link("#/playground", "Playground"), link("#/projects", "Projects"),
      link("#/checkpoint", "Checkpoint"), link("#/review", "Review", due > 0 && h("span", { class: "count", "aria-label": plural(due, "question") + " due" }, String(due))),
      link("#/reference", "Reference")),
    h("div", { class: "actions" },
      h("button", { type: "button", class: "search-pill", onclick: openSearch, "aria-label": "Search lessons", "aria-keyshortcuts": "Control+K" },
        icon(ICONS.search), h("span", { class: "label" }, "Search"), h("kbd", {}, mac ? "⌘K" : "Ctrl K")),
      h("button", { type: "button", class: "tutor-button", onclick: toggleTutor }, "Tutor"),
      state?.summary && xpBadge(state.summary),
      a && !a.signedIn && h("a", { class: "button primary sign-in", href: "#/account" }, "Sign in"),
      trigger),
    menu(a), state?.summary && xpCard(state.summary)));
}

// Levels: level 2 needs 100 XP, and each level after it needs 100 more than the one before.
const LEVELS = ["Hello, World", "Variable", "Looper", "Slicer", "Mapper", "Struct builder", "Interface", "Goroutine",
  "Channel keeper", "Tester", "Server builder", "Graph walker", "Gopher", "Piscine ready"];
function levelOf(xp) {
  let n = 1, start = 0;
  while (xp >= start + 100 * n) start += 100 * n++;
  const need = 100 * n;
  return { n, need, into: xp - start, name: LEVELS[Math.min(n, LEVELS.length) - 1], tier: [1, 3, 5, 8, 11].findLastIndex((t) => n >= t) };
}

let shownXp = null; // what the badge showed last, so a gain can count up from it
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// xpBadge sits in the corner of the bar: a ring that fills on the way to the next level.
function xpBadge(s) {
  const now = levelOf(s.xp);
  const from = shownXp ?? s.xp;
  shownXp = s.xp;
  const was = levelOf(from);
  const fill = (l) => (100 * l.into) / l.need;
  const circle = (cls) => {
    const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    for (const [k, v] of Object.entries({ class: cls, cx: 18, cy: 18, r: 15.9155, pathLength: 100 })) c.setAttribute(k, v);
    return c;
  };
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 36 36");
  const bar = circle("fill");
  bar.style.strokeDashoffset = 100 - (was.n === now.n ? fill(was) : 0);
  svg.append(circle("track"), bar);
  const amount = h("span", { class: "amount" }, from.toLocaleString("en"));
  const badge = h("button", { type: "button", class: "xp", popovertarget: "xp", "data-tier": now.tier,
    "aria-label": `Level ${now.n}, ${s.xp} XP. ${now.need - now.into} XP to level ${now.n + 1}.` },
    h("span", { class: "ring", "aria-hidden": "true" }, svg, h("b", {}, String(now.n))),
    h("span", { class: "total", "aria-hidden": "true" }, amount, h("small", {}, "XP")));
  requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.strokeDashoffset = 100 - fill(now); }));
  if (s.xp > from) {
    badge.classList.add("gain");
    if (now.n > was.n) badge.classList.add("level-up");
    badge.append(h("span", { class: "plus", "aria-hidden": "true" }, `+${s.xp - from}`));
    if (calm()) amount.textContent = s.xp.toLocaleString("en");
    else {
      const t0 = performance.now();
      const step = (t) => {
        const k = Math.min(1, (t - t0) / 700);
        amount.textContent = Math.round(from + (s.xp - from) * (1 - (1 - k) ** 3)).toLocaleString("en");
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }
  }
  return badge;
}

// xpCard opens from the badge: the level, the way to the next one, and today.
function xpCard(s) {
  const l = levelOf(s.xp);
  const bar = h("i");
  bar.style.width = `${(100 * l.into) / l.need}%`;
  return h("div", { id: "xp", popover: "", class: "menu xp-card", "data-tier": l.tier },
    h("div", { class: "head" }, h("span", { class: "big" }, String(l.n)),
      h("span", {}, h("small", {}, `Level ${l.n}`), h("strong", {}, l.name))),
    h("div", { class: "track", role: "progressbar", "aria-label": `Level ${l.n + 1}`, "aria-valuemin": "0", "aria-valuemax": String(l.need), "aria-valuenow": String(l.into) }, bar),
    h("p", {}, `${l.need - l.into} XP to level ${l.n + 1}`, l.n < LEVELS.length ? `: ${LEVELS[l.n]}` : ""),
    h("dl", {},
      h("div", {}, h("dt", {}, "All your XP"), h("dd", {}, s.xp.toLocaleString("en"))),
      h("div", {}, h("dt", {}, "Today"), h("dd", {}, `${s.today} of ${s.goal}`)),
      h("div", {}, h("dt", {}, "Days in a row"), h("dd", {}, String(s.streak)))),
    h("p", { class: "soft" }, "A lesson gives 10 XP, an exercise 25 and a quiz question 5."));
}

// menu holds what is used now and then: the account, saving, settings and the theme.
function menu(a) {
  const close = () => document.getElementById("menu")?.hidePopover();
  const item = (href, text, sub) => h("a", { class: "item", href, onclick: close }, h("span", {}, text), sub && h("small", {}, sub));
  const dark = document.documentElement.dataset.theme === "dark";
  const status = a?.signedIn && (a.locked ? "Locked. Enter your password." : a.error ? a.error : a.waiting ? "Saving soon…" : "All your work is saved.");
  return h("div", { id: "menu", popover: "", class: "menu" },
    a?.signedIn && h("a", { class: "me", href: "#/account", onclick: close },
      h("span", { class: "avatar", "aria-hidden": "true" }, a.username.slice(0, 1).toUpperCase()),
      h("span", {}, h("strong", {}, a.username), h("small", { class: a.locked || a.error ? "warn" : "" }, status))),
    a && !a.signedIn && h("div", { class: "me" }, h("span", {},
      h("strong", {}, "Save your work everywhere"), h("small", {}, "Sign in and your progress follows you to any computer.")),
      h("a", { class: "button primary", href: "#/account", onclick: close }, "Sign in")),
    h("div", { class: "group" },
      a?.signedIn && item("#/account", "Your account", "Password, sign out"),
      item("#/save", "Save your work", STATIC ? "Download a copy" : "This computer and GitHub"),
      item("#/settings", "Settings", "Daily goal, tutor, editor")),
    h("div", { class: "group" },
      h("button", { type: "button", class: "item switch", role: "switch", "aria-checked": String(dark), onclick: toggleTheme },
        h("span", {}, "Dark mode"), h("i", { "aria-hidden": "true" }))));
}

// Work that arrives from another device updates the progress. Only the home
// page is drawn again, so nothing that is being typed is lost.
document.addEventListener("learn-go-synced", async (e) => {
  if (!state) return;
  await loadState();
  if (e.detail?.codes) toast("Work from your other device arrived. Open an exercise again to see it.");
  if ((location.hash || "#/") === "#/") route();
  else drawTop();
});

function toggleTheme() {
  const t = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem("theme", t); } catch {}
  document.querySelector("#menu .switch")?.setAttribute("aria-checked", String(t === "dark"));
}

/* Home */

const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function week() {
  const list = h("ul", { class: "week", "aria-label": "The last seven days" });
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const xp = state.progress.days[localDay(d)] || 0;
    const cls = [xp >= state.summary.goal ? "met" : xp > 0 ? "hit" : "", i === 0 ? "now" : ""].join(" ");
    list.append(h("li", { class: cls, title: `${xp} XP` }, h("i"), d.toLocaleDateString("en", { weekday: "short" })));
  }
  return list;
}

function home() {
  const { summary: s } = state;
  const next = nextLesson();
  const lessonsDone = allLessons().filter((l) => isDone(l.id)).length;
  const started = lessonsDone > 0 || s.xp > 0;
  const left = s.goal - s.today;
  const hero = next
    ? [h("h1", {}, started ? next.title : "Learn Go, starting from nothing"),
      h("p", { class: "lead" }, started ? next.summary : "Short lessons, real programs you can change and run, and exercises that check themselves. You begin with the terminal and GitHub, then write your first program."),
      h("a", { class: "button primary big", href: "#/lesson/" + next.id }, started ? "Continue" : "Start the first lesson")]
    : [h("h1", {}, "You finished every lesson here"),
      h("p", { class: "lead" }, "Keep your memory fresh with the review, and build something of your own in the playground."),
      h("a", { class: "button primary big", href: "#/review" }, "Open the review")];
  const today = h("div", { class: "today" },
    h("p", {}, `${plural(lessonsDone, "lesson")} done and ${s.xp} XP earned.`),
    h("p", {}, left > 0 ? `${left} more XP reaches today's goal of ${s.goal}.` : `You reached today's goal of ${s.goal} XP.`),
    s.streak > 0 && h("p", {}, `${plural(s.streak, "day")} in a row. Your longest run is ${plural(s.longest, "day")}.`),
    week());
  const modules = state.modules.map((m) => {
    const count = m.lessons.filter((l) => isDone(l.id)).length;
    const later = m.lessons.length === 0;
    const slots = later ? (m.planned || []).map(() => h("i")) : m.lessons.map((l) => h("i", { class: isDone(l.id) ? "done" : l.id === next?.id ? "here" : "" }));
    const rows = later
      ? (m.planned || []).map((p) => h("li", {}, h("span", { class: "row soft" }, h("span", { class: "dot" }), p, "")))
      : m.lessons.map((l) => h("li", {}, h("a", { href: "#/lesson/" + l.id },
          h("span", { class: "dot " + (isDone(l.id) ? "done" : l.id === next?.id ? "here" : "") }),
          h("span", {}, l.title), h("span", { class: "time" }, isDone(l.id) ? "Done" : `${l.minutes} min`))));
    return h("details", { class: "module", open: m.lessons.some((l) => l.id === next?.id) },
      h("summary", {},
        h("div", {}, h("h2", {}, m.title), h("p", {}, m.summary)),
        h("div", { class: "channel" + (later ? " later" : ""), role: "img", "aria-label": later ? "Not written yet" : `${count} of ${m.lessons.length} lessons done` }, slots)),
      later && h("p", { class: "soft" }, "These lessons are planned and not written yet."),
      h("ul", { class: "lessons" }, rows));
  });
  return (h("div", { class: "page" }, h("section", { class: "next" }, h("div", {}, hero), today),
    h("section", { "aria-label": "Course" }, modules)));
}

/* Lesson */

function question(q, { onAnswer }) {
  const why = h("p", { class: "why", hidden: true, "aria-live": "polite" });
  let answered = false;
  const buttons = q.options.map((text, i) => h("button", { type: "button", class: "choice", onclick: async () => {
    if (answered) return;
    answered = true;
    try {
      const { summary } = await api("quiz/" + q.id, { method: "POST", body: { choice: i } });
      setSummary(summary);
    } catch (err) {
      answered = false;
      return toast(err.message);
    }
    buttons.forEach((b, j) => {
      b.disabled = true;
      if (j === q.answer) b.classList.add("right");
      else if (j === i) b.classList.add("wrong");
    });
    why.hidden = false;
    why.replaceChildren(h("strong", {}, i === q.answer ? "Correct. " : "Not quite. "), ...inline(q.why));
    onAnswer?.(i === q.answer);
  } }, ...inline(text)));
  return h("fieldset", { class: "question" }, h("legend", {}, ...inline(q.text)), buttons, why);
}

async function lessonPage(id) {
  const [{ lesson, code }, whole] = await Promise.all([api("lesson/" + encodeURIComponent(id)), auditsOf(id)]);
  const module = state.modules.find((m) => m.id === lesson.module);
  const list = allLessons();
  const at = list.findIndex((l) => l.id === id);
  const prev = list[at - 1];
  const next = list[at + 1];
  state.progress.last = id;
  setLesson(`${lesson.title}. ${lesson.summary}`);

  const body = lesson.blocks.map((b) => {
    switch (b.type) {
      case "text": return markdown(b.text);
      case "run": return lab({ code: b.code, input: b.input, args: b.args, files: b.files, label: "Example program", ask }).el;
      case "exercise": return task(b.exercise, { saved: code[b.id], state: state.progress.exercises[b.id], ask, onSummary: (s, passed) => {
        const e = (state.progress.exercises[b.id] ||= { attempts: 0 });
        e.attempts++;
        if (passed) e.passed ||= "now";
        setSummary(s);
      } });
      case "quiz": return h("section", { class: "quiz prose", "aria-label": "Quiz" }, h("h2", {}, "Check yourself"), b.quiz.map((q) => question(q, {})));
    }
  });

  let timer;
  let pending = null;
  const notes = h("textarea", { rows: 4, id: "notes", placeholder: "Write what you want to remember" });
  notes.value = state.progress.lessons[id]?.notes || "";
  const saveNotes = async () => {
    clearTimeout(timer);
    if (pending === null) return;
    const text = pending;
    pending = null;
    (state.progress.lessons[id] ||= {}).notes = text;
    try {
      await api(`lesson/${id}/notes`, { method: "POST", body: { notes: text }, keepalive: text.length < 60000 });
    } catch (err) {
      toast(err.message);
    }
  };
  notes.addEventListener("input", () => { pending = notes.value; clearTimeout(timer); timer = setTimeout(saveNotes, 700); });
  notes.addEventListener("blur", saveNotes);

  const finish = h("button", { type: "button", class: "primary big", onclick: async () => {
    finish.disabled = true;
    try {
      if (!isDone(id)) {
        const { summary } = await api(`lesson/${id}/done`, { method: "POST", body: {} });
        (state.progress.lessons[id] ||= {}).done = "now";
        setSummary(summary);
      }
      location.hash = next ? "#/lesson/" + next.id : "#/";
    } catch (err) {
      toast(err.message);
      finish.disabled = false;
    }
  } }, isDone(id) ? (next ? "Next lesson" : "Back to the course") : (next ? "Finish and continue" : "Finish the lesson"));

  return (h("div", { class: "reader" },
    h("nav", { class: "side", "aria-label": module.title }, h("h2", {}, module.title),
      h("ol", {}, module.lessons.map((l) => h("li", {}, h("a", { href: "#/lesson/" + l.id, "aria-current": l.id === id ? "page" : undefined },
        h("span", { class: "dot " + (isDone(l.id) ? "done" : "") }), l.title))))),
    h("article", {}, h("h1", {}, lesson.title), h("p", { class: "lead" }, lesson.summary), body,
      whole,
      h("section", { class: "notes" }, h("label", { for: "notes" }, "Your notes"), notes),
      h("div", { class: "finish" }, finish, h("span", { class: "gap" }), prev && h("a", { href: "#/lesson/" + prev.id }, "Previous: " + prev.title)))));
}

/* Other pages */

const page = (title, lead, ...rest) => h("div", { class: "page narrow" }, h("h1", {}, title), lead && h("p", { class: "lead" }, lead), ...rest);

const sample = `package main

import "fmt"

func main() {
	fmt.Println("Hello from the playground")
}
`;

async function playground() {
  const { code } = await api("code/playground");
  const { el } = lab({ code: code ?? sample, reset: sample, hasInput: true, label: "Playground", ask, ownFiles: "playground-files",
    onChange: (c) => api("code/playground", { method: "PUT", body: { code: c }, keepalive: c.length < 60000 }).catch((e) => toast(e.message)) });
  return (page("Playground", "Write any Go program and run it. Your code saves as you type.", el,
    h("p", { class: "soft" }, "Press ", h("kbd", {}, "Ctrl"), " + ", h("kbd", {}, "Enter"), " to run. Programs run inside the browser, without internet, for up to 10 seconds. Go version: ", state.go || "not found", ".")));
}

/* Checkpoint: a practice exam with a clock. It continues after a reload. */

const examKey = "checkpoint";
const readExam = () => {
  try {
    const e = JSON.parse(localStorage.getItem(examKey));
    return e && Array.isArray(e.picks) && e.start && e.minutes ? e : null;
  } catch {
    return null;
  }
};
const writeExam = (e) => {
  if (e) localStorage.setItem(examKey, JSON.stringify(e));
  else localStorage.removeItem(examKey);
};

async function checkpoint() {
  const { levels, results } = await api("checkpoint");
  const find = (id) => levels.flatMap((l) => l.exercises).find((x) => x.id === id);
  const box = h("div", { class: "page narrow" });

  const start = async (minutes) => {
    const passed = (x) => Boolean(state.progress.exercises[x.id]?.passed);
    const picks = levels.map((l) => {
      const fresh = l.exercises.filter((x) => !passed(x));
      const from = fresh.length ? fresh : l.exercises;
      return from[Math.floor(Math.random() * from.length)].id;
    });
    for (const id of picks) await api("code/" + id, { method: "DELETE" });
    writeExam({ start: Date.now(), minutes, level: 0, picks });
    show();
  };

  const finish = async (e) => {
    writeExam(null);
    setExam(false);
    const minutes = Math.min(e.minutes, Math.round((Date.now() - e.start) / 60000));
    try {
      await api("checkpoint", { method: "POST", body: { level: e.level, of: e.picks.length, minutes } });
    } catch (err) {
      toast(err.message);
    }
    fill(box, h("h1", {}, e.level === e.picks.length ? "Every level solved" : `You solved ${plural(e.level, "level")} of ${e.picks.length}`),
      h("p", { class: "lead" }, `It took ${plural(minutes, "minute")}. ${e.level === e.picks.length ? "Try again with other exercises to be sure." : "Look at the one that stopped you, practise it, and try again."}`),
      e.picks.map((id, i) => {
        const ex = find(id);
        const place = h("div");
        return h("section", { class: "panel" }, h("h2", {}, `Level ${i + 1}: ${ex.title}`), h("p", {}, i < e.level ? "Solved" : "Not solved"),
          i <= e.level && h("button", { type: "button", onclick: async (ev) => {
            ev.target.disabled = true;
            try {
              const { code } = await api(`exercise/${id}/solution`, { method: "POST", body: {} });
              place.replaceChildren(snippet(code, "go"));
            } catch (err) {
              toast(err.message);
              ev.target.disabled = false;
            }
          } }, "Show one solution"), place);
      }),
      h("p", {}, h("a", { class: "button primary", href: "#/" }, "Back to the course")));
    scrollTo(0, 0);
  };

  function intro() {
    const best = results.reduce((m, r) => Math.max(m, r.level), 0);
    fill(box, h("h1", {}, "Checkpoint"),
      h("p", { class: "lead" }, `A practice exam. You get one exercise for each of the ${levels.length} levels, and the next level opens when you solve the one before it.`),
      h("ul", {}, h("li", {}, "There are no hints, no solutions and no tutor."), h("li", {}, "You can check your code as often as you like."),
        h("li", {}, "The clock keeps running if you leave this page.")),
      h("p", {}, "The exercises follow the style of the public 01-edu exercises. The ones in a real checkpoint can be different."),
      h("section", { class: "panel" }, h("h2", {}, "Choose how long"), h("div", { class: "row" },
        [[60, "1 hour"], [120, "2 hours"], [240, "4 hours"]].map(([m, name]) => h("button", { type: "button", class: "primary", onclick: async (ev) => {
          ev.target.disabled = true;
          try {
            await start(m);
          } catch (err) {
            toast(err.message);
            ev.target.disabled = false;
          }
        } }, name)))),
      results.length > 0 && h("section", { class: "panel" }, h("h2", {}, `Your best: level ${best}`),
        h("ul", {}, results.slice(-8).reverse().map((r) => h("li", {}, `${new Date(r.date).toLocaleDateString("en", { dateStyle: "medium" })}: ${r.level} of ${r.of} levels in ${plural(r.minutes, "minute")}`)))));
  }

  async function show() {
    const e = readExam();
    if (!e || e.picks.some((id) => !find(id))) {
      writeExam(null);
      setExam(false);
      return intro();
    }
    const end = e.start + e.minutes * 60000;
    if (e.level >= e.picks.length || Date.now() >= end) return finish(e);
    setExam(true);
    const ex = find(e.picks[e.level]);
    const { code } = await api("code/" + ex.id);
    const clock = h("span", { class: "clock", role: "timer", "aria-label": "Time left" });
    let over = false;
    const tick = () => {
      const left = Math.max(0, Math.round((end - Date.now()) / 1000));
      const two = (n) => String(n).padStart(2, "0");
      clock.textContent = `${Math.floor(left / 3600)}:${two(Math.floor(left / 60) % 60)}:${two(left % 60)}`;
      clock.classList.toggle("low", left < 300);
      if (left > 0 || over) return;
      over = true;
      clearInterval(timer);
      if (box.isConnected) finish(e);
    };
    const timer = setInterval(() => {
      if (!clock.isConnected) clearInterval(timer);
      else tick();
    }, 1000);
    fill(box, h("h1", {}, `Level ${e.level + 1}: ${ex.title}`),
      h("div", { class: "exam" }, clock,
        h("div", { class: "channel", role: "img", "aria-label": `${e.level} of ${e.picks.length} levels solved` }, e.picks.map((_, i) => h("i", { class: i < e.level ? "done" : i === e.level ? "here" : "" }))),
        h("button", { type: "button", onclick: () => {
          if (!confirm("End this checkpoint now?")) return;
          clearInterval(timer);
          finish(e);
        } }, "End")),
      task(ex, { saved: code ?? undefined, state: null, ask, exam: true, onSummary: (s, passed) => {
        const x = (state.progress.exercises[ex.id] ||= { attempts: 0 });
        x.attempts++;
        setSummary(s);
        if (!passed || over) return;
        x.passed ||= "now";
        clearInterval(timer);
        writeExam({ ...e, level: e.level + 1 });
        const last = e.level + 1 === e.picks.length;
        const next = h("button", { type: "button", class: "primary big", onclick: show }, last ? "See the result" : "Next level");
        box.append(next);
        next.focus();
      } }));
    tick();
    scrollTo(0, 0);
  }

  await show();
  return box;
}

// strugglePanel lists the lessons where most went wrong.
function strugglePanel() {
  const known = new Map(allLessons().map((l) => [l.id, l]));
  const list = struggles(state.progress).filter((s) => known.has(s.lesson)).slice(0, 5);
  if (!list.length) return null;
  const why = (s) => [s.looked && `you looked at ${plural(s.looked, "solution")}`, s.open && `${plural(s.open, "exercise")} not solved yet`,
    s.tries && `${plural(s.tries, "exercise")} took many tries`, s.wrong && `${plural(s.wrong, "question")} went wrong`].filter(Boolean).join(", ");
  return h("section", { class: "again" }, h("h2", {}, "Where it was hard"),
    h("p", {}, "The lessons that gave you the most trouble, the hardest first. Read one again. It leaves this list when you solve its hard exercises again on this page, and answer its questions right."),
    h("ul", { class: "struggles" }, list.map((s) => h("li", {}, h("span", {}, h("strong", {}, known.get(s.lesson).title), h("small", {}, why(s))),
      h("a", { class: "button", href: "#/lesson/" + s.lesson }, "Open the lesson")))));
}

async function review() {
  state.progress = (await api("state")).progress;
  const { questions, exercises } = await api("review");
  if (!questions.length && !exercises.length) {
    const any = Object.keys(state.progress.quiz).length > 0;
    return (page("Review", any ? "Nothing to review today. Questions come back after 1, 3, 7, 16 and 35 days, right before you would forget them." : "Answer the quizzes in the lessons. Questions come back here on the days you need them.",
      h("a", { class: "button primary", href: nextLesson() ? "#/lesson/" + nextLesson().id : "#/" }, "Go to the next lesson"), strugglePanel()));
  }
  // Exercises that took many tries, or a look at the solution, are solved again.
  const again = exercises.length > 0 && h("section", { class: "again" }, h("h2", {}, "Solve again"),
    h("p", {}, "These took you many tries, or a look at the solution. Solve them once more from the start. Your first code stays saved in the lesson."),
    exercises.map((ex) => {
      const place = h("div");
      const open = h("button", { type: "button", onclick: () => {
        open.hidden = true;
        place.replaceChildren(task(ex, { state: null, ask, practice: true, onSummary: (s, passed) => {
          setSummary(s);
          note.textContent = passed ? "Solved without help. It comes back later, or stays away when you know it." : "It comes back tomorrow.";
        } }));
      } }, "Start");
      const note = h("span", { class: "soft", role: "status" });
      return h("div", { class: "again-item" }, h("div", { class: "row" }, h("strong", {}, ex.title), open, note), place);
    }));
  if (!questions.length) return page("Review", null, again, strugglePanel());
  let i = 0;
  let right = 0;
  const box = h("div");
  const progress = h("p", { class: "soft" });
  const show = () => {
    if (i >= questions.length) {
      progress.textContent = "";
      fill(box, h("h2", {}, `${right} of ${questions.length} correct`),
        h("p", {}, right === questions.length ? "Well remembered. These will come back later." : "The ones you missed stay in today's review."),
        h("a", { class: "button primary", href: "#/" }, "Back to the course"));
      return;
    }
    progress.textContent = `Question ${i + 1} of ${questions.length}`;
    const next = h("button", { type: "button", class: "primary", hidden: true, onclick: () => { i++; show(); box.querySelector("button, a")?.focus(); } }, i + 1 < questions.length ? "Next question" : "See the result");
    fill(box, question(questions[i], { onAnswer: (ok) => { if (ok) right++; next.hidden = false; next.focus(); } }), next);
  };
  show();
  return (page("Review", null, progress, box, again, strugglePanel()));
}

async function reference() {
  const { text } = await api("reference");
  return (page("Reference", "The Go you use every day, on one page.", markdown(text)));
}

// On the public website, work stays in the browser. A downloaded file is the copy.
async function browserSavePage() {
  const { exportWork, importWork } = await local();
  const result = h("p", { class: "result", role: "status" });
  const download = h("button", { type: "button", class: "primary big", onclick: () => {
    const blob = new Blob([JSON.stringify(exportWork(), null, 2)], { type: "application/json" });
    const a = h("a", { href: URL.createObjectURL(blob), download: `learn-go-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    result.textContent = "Downloaded. Keep the file somewhere safe, like your Google Drive or a USB stick.";
  } }, "Download my work");
  const file = h("input", { id: "file", type: "file", accept: ".json,application/json", onchange: async () => {
    const f = file.files[0];
    if (!f) return;
    try {
      const saved = JSON.parse(await f.text());
      if (!confirm("Replace the progress and code in this browser with the ones in this file?")) return;
      const n = importWork(saved);
      toast(`Loaded your work and ${plural(n, "saved exercise")}`);
      setTimeout(() => location.reload(), 800);
    } catch (err) {
      loaded.textContent = err instanceof SyntaxError ? "This file could not be read." : err.message;
    } finally {
      file.value = "";
    }
  } });
  const loaded = h("p", { class: "result", role: "status" });
  const acc = state.account;
  const cloud = acc?.available && h("section", { class: "panel" },
    h("h2", {}, acc.signedIn ? "Saved to your account" : "Keep your work on every computer"),
    acc.signedIn
      ? h("p", {}, acc.locked ? "Enter your password to unlock your work on this device." : acc.error || `Signed in as ${acc.username}. Your work is saved to your account, encrypted, as you go.`)
      : h("p", {}, "Sign in, and your progress and code are saved to your account and follow you to any computer."),
    h("div", { class: "row" }, h("a", { class: "button primary", href: "#/account" }, acc.signedIn ? "Open your account" : "Sign in")));
  return page("Save your work", "On this website, your progress and code are kept in this browser as you go. Download a copy now and then.",
    cloud,
    h("section", { class: "panel" }, h("h2", {}, "Download a copy"),
      h("p", {}, "The file holds your progress, your notes and the code of every exercise."), h("div", { class: "row" }, download), result),
    h("section", { class: "panel" }, h("h2", {}, "Load a copy"),
      h("p", {}, "Use it in another browser or on another computer. It replaces what this browser has."),
      h("label", { for: "file" }, "Your Learn Go file"), file, loaded),
    h("section", { class: "panel" }, h("h2", {}, "When the browser forgets"),
      h("p", {}, "A private window, or clearing this website's data, removes your work from the browser. Your downloaded copy brings it back.")));
}

/* Account: sign in to keep your work in the cloud (public website only). */

// passwordField is a password input with a button that shows what was typed.
function passwordField(id, label, autocomplete) {
  const input = h("input", { id, type: "password", autocomplete, required: true, maxlength: "200", spellcheck: "false" });
  const eye = h("button", { type: "button", class: "plain eye", "aria-controls": id, "aria-pressed": "false", onclick: () => {
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    eye.textContent = show ? "Hide" : "Show";
    eye.setAttribute("aria-pressed", String(show));
  } }, "Show");
  return { input, field: h("div", { class: "field" }, h("label", { for: id }, label), h("div", { class: "with-button" }, input, eye)) };
}

// accountForm runs one account action, and shows its progress and errors.
function accountForm({ label, busy, fields, note, onSubmit }) {
  const error = h("p", { class: "error", role: "alert", hidden: true });
  const submit = h("button", { type: "submit", class: "primary big wide" }, label);
  const form = h("form", { class: "stack", novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    error.hidden = true;
    submit.disabled = true;
    submit.textContent = busy;
    try {
      await onSubmit();
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
    }
    submit.disabled = false;
    submit.textContent = label;
  } }, ...fields, note, error, submit);
  return form;
}

async function signedIn(status, message) {
  state = null;
  await loadState();
  state.account = status;
  toast(message);
  location.hash = "#/";
}

async function accountPage() {
  if (!STATIC) {
    return page("Your account", "On this computer, your work is saved in the my-work folder and on GitHub. Accounts are for the online website.",
      h("a", { class: "button primary", href: "#/save" }, "Open Save"));
  }
  const s = await api("account");
  state.account = s;
  if (!s.available) {
    return page("Your account", "Accounts are not turned on for this website yet. Your work is kept in this browser, and Save downloads a copy.",
      h("a", { class: "button primary", href: "#/save" }, "Open Save"));
  }
  if (!s.signedIn) return signInPage();
  if (s.locked) {
    const pw = passwordField("unlock-password", "Password", "current-password");
    return h("div", { class: "auth" }, h("div", { class: "auth-card" },
      h("h1", {}, "Welcome back"),
      h("p", { class: "lead" }, `Enter the password of ${s.username} to unlock your work on this device.`),
      accountForm({ label: "Unlock", busy: "Unlocking…", fields: [h("input", { type: "text", autocomplete: "username", value: s.username, hidden: true, readonly: true }), pw.field],
        onSubmit: async () => signedIn(await api("account/unlock", { method: "POST", body: { password: pw.input.value } }), "Unlocked. Your work is up to date.") }),
      h("p", { class: "soft center" }, "Not you? ", h("button", { type: "button", class: "link", onclick: () => signOut(false) }, "Sign out"))));
  }
  return accountSettings(s);
}

function signInPage() {
  let mode = location.hash.endsWith("/new") ? "new" : "in";
  const card = h("div", { class: "auth-card" });
  const draw = () => {
    const user = h("input", { id: "username", type: "text", autocomplete: "username", required: true, maxlength: "30", autocapitalize: "none", spellcheck: "false" });
    const pw = passwordField("password", "Password", mode === "new" ? "new-password" : "current-password");
    const again = mode === "new" && passwordField("password2", "Password again", "new-password");
    const fields = [h("div", { class: "field" }, h("label", { for: "username" }, "Username"), user,
      mode === "new" && h("p", { class: "hint" }, "3 to 30 small letters and digits; a dot, dash or underscore can come after the first one. Others never see it.")), pw.field, again && again.field];
    const note = mode === "new"
      ? h("p", { class: "hint" }, "At least 10 characters. Your password locks your work, so nobody can reset it, not even us. Keep it somewhere safe.")
      : null;
    card.replaceChildren(
      h("h1", {}, mode === "new" ? "Create your account" : "Sign in"),
      h("p", { class: "lead" }, mode === "new" ? "Your progress and code are saved to your account and follow you to every computer." : "Pick up where you left off, on any computer."),
      h("div", { class: "tabs", role: "tablist" },
        h("button", { type: "button", role: "tab", "aria-selected": String(mode === "in"), onclick: () => { mode = "in"; draw(); } }, "Sign in"),
        h("button", { type: "button", role: "tab", "aria-selected": String(mode === "new"), onclick: () => { mode = "new"; draw(); } }, "Create account")),
      accountForm({
        label: mode === "new" ? "Create account" : "Sign in", busy: mode === "new" ? "Creating your account…" : "Signing in…", fields, note,
        onSubmit: async () => {
          if (mode === "new" && pw.input.value !== again.input.value) throw new Error("The two passwords are not the same.");
          const path = mode === "new" ? "account/signup" : "account/signin";
          const status = await api(path, { method: "POST", body: { username: user.value, password: pw.input.value } });
          await signedIn(status, mode === "new" ? "Your account is ready. Your work is saved to it." : "Signed in. Your work is up to date.");
        },
      }),
      h("p", { class: "soft center small" }, "Your password never leaves this device, and your work is encrypted before it is saved."));
    if (card.isConnected) card.querySelector("#username").focus();
  };
  draw();
  return h("div", { class: "auth" }, card);
}

async function signOut(force) {
  try {
    state.account = await api("account/signout", { method: "POST", body: { force } });
  } catch (err) {
    if (!confirm(err.message + "\n\nSign out anyway? Changes that are not saved yet will be lost.")) return;
    state.account = await api("account/signout", { method: "POST", body: { force: true } });
  }
  state = null;
  await loadState();
  toast("Signed out. Your work stays in your account.");
  location.hash = "#/account";
  route();
}

function accountSettings(s) {
  const when = (t) => (t ? new Date(t).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" }) : "never");
  const line = h("p", { role: "status" });
  const describeSync = (t) => {
    line.textContent = t.error ? t.error : t.waiting ? "Saving soon…" : `Everything is saved. Last save: ${when(t.saved)}.`;
    line.className = t.error ? "error" : "ok";
  };
  describeSync(s);
  const save = h("button", { type: "button", onclick: async () => {
    save.disabled = true;
    try { describeSync(state.account = await api("account/sync", { method: "POST" })); } catch (err) { describeSync({ ...s, error: err.message }); }
    save.disabled = false;
  } }, "Save now");
  const current = passwordField("current", "Current password", "current-password");
  const next = passwordField("next", "New password", "new-password");
  const gone = passwordField("delete-password", "Password", "current-password");
  return page("Your account", null,
    h("section", { class: "panel account-head" },
      h("div", { class: "avatar", "aria-hidden": "true" }, s.username.slice(0, 1).toUpperCase()),
      h("div", {}, h("h2", {}, s.username), line),
      h("div", { class: "row" }, save, h("button", { type: "button", onclick: () => signOut(false) }, "Sign out"))),
    h("section", { class: "panel" }, h("h2", {}, "How your work is protected"),
      h("ul", { class: "checks" },
        h("li", {}, "Your password never leaves this device. Google only gets a value made from it."),
        h("li", {}, "Your work is encrypted here with AES-256 before it is saved, with a key only your password can make."),
        h("li", {}, "Everything travels over HTTPS, and only you can read or change your saved work."))),
    h("section", { class: "panel" }, h("h2", {}, "Change your password"),
      accountForm({ label: "Change password", busy: "Changing…", fields: [h("input", { type: "text", autocomplete: "username", value: s.username, hidden: true, readonly: true }), current.field, next.field],
        note: h("p", { class: "hint" }, "Other devices will ask for the new password."),
        onSubmit: async () => {
          state.account = await api("account/password", { method: "POST", body: { current: current.input.value, next: next.input.value } });
          toast("Password changed");
          route();
        } })),
    h("section", { class: "panel danger" }, h("h2", {}, "Delete your account"),
      h("p", {}, "This removes your account and your saved work from the cloud for good. This browser keeps its copy."),
      accountForm({ label: "Delete my account", busy: "Deleting…", fields: [gone.field],
        onSubmit: async () => {
          if (!confirm("Delete your account and the work saved in it? This cannot be undone.")) return;
          state.account = await api("account/delete", { method: "POST", body: { password: gone.input.value } });
          toast("Your account was deleted.");
          location.hash = "#/";
        } })));
}

async function savePage() {
  if (STATIC) return browserSavePage();
  const s = await api("save");
  const result = h("p", { class: "result", role: "status" });
  const button = h("button", { type: "button", class: "primary big", onclick: async () => {
    button.disabled = true;
    button.textContent = "Saving…";
    result.textContent = s.remote ? "The first time, GitHub may open a window and ask you to sign in." : "";
    try {
      const r = await api("save", { method: "POST", body: {} });
      result.textContent = r.message + (r.detail ? "\n\n" + r.detail : "");
      Object.assign(s, await api("save"));
      status.replaceChildren(...describe(s));
    } catch (err) {
      result.textContent = err.message;
    }
    button.disabled = false;
    button.textContent = label();
  } }, "");
  const label = () => (s.remote ? "Save to GitHub" : "Save on this computer");
  button.textContent = label();
  const status = h("div", {}, describe(s));
  const url = h("input", { id: "repo", type: "url", placeholder: "https://github.com/your-name/learn-go", autocomplete: "off" });
  url.value = s.remote.replace(/\.git$/, "");
  const connected = h("p", { class: "result", role: "status" });
  const connect = h("form", { onsubmit: async (e) => {
    e.preventDefault();
    try {
      Object.assign(s, await api("save/connect", { method: "POST", body: { url: url.value } }));
      connected.textContent = "Connected. Now press Save to GitHub.";
      button.textContent = label();
      status.replaceChildren(...describe(s));
    } catch (err) {
      connected.textContent = err.message;
    }
  } }, h("label", { for: "repo" }, "Repository address"), h("div", { class: "row" }, url, h("button", { type: "submit" }, "Connect")), connected);

  return (page("Save your work", "Progress and code are written to this computer as you go. Saving makes a Git commit, and puts a copy on GitHub when it is connected.",
    h("section", { class: "panel" }, status, h("div", { class: "row" }, button), result),
    h("section", { class: "panel" }, h("h2", {}, s.remote ? "Connected repository" : "Connect GitHub"),
      !s.remote && h("ol", {},
        h("li", {}, "Open ", h("a", { href: "https://github.com/new?name=learn-go&visibility=private", target: "_blank", rel: "noopener" }, "a new GitHub repository"), ". Keep it private and leave every “Add” option off."),
        h("li", {}, "Press Create repository, then copy the address from the browser."),
        h("li", {}, "Paste it here.")),
      connect),
    h("section", { class: "panel" }, h("h2", {}, "If something goes wrong"),
      h("p", {}, "Your work is in the ", h("code", {}, "my-work"), " folder. The previous version of your progress is kept in ", h("code", {}, "progress.backup.json"), " and is restored by itself if the main file is damaged."),
      h("p", {}, "On a new computer, install Git, clone your repository, and open “Start Learn Go”. It offers to install the rest, and everything you saved to GitHub comes back."))));
}

function describe(s) {
  if (!s.git) return [h("p", {}, "Git is not installed on this computer.")];
  if (!s.repo) return [h("p", {}, "This folder is not a Git repository yet.")];
  const when = s.last ? new Date(s.last).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" }) : "";
  return [
    h("p", {}, s.changed ? `${plural(s.changed, "file")} changed since your last save.` : "Everything is saved in Git on this computer."),
    s.remote && h("p", {}, !s.pushed ? "Nothing is on GitHub yet." : s.ahead ? `${plural(s.ahead, "save")} not on GitHub yet.` : "GitHub has your latest save."),
    when && h("p", { class: "soft" }, "Last save: " + when),
    s.error && h("p", { class: "soft" }, s.error),
  ].filter(Boolean);
}

// The browser offers to install the website. The offer is kept for the button.
let install = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); install = e; });
if (STATIC && "serviceWorker" in navigator) addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));

function offlinePanel() {
  const status = h("p", { class: "soft", role: "status" });
  const kept = () => { try { return localStorage.getItem("offline") === state.go; } catch { return false; } };
  const ready = "Everything is saved in this browser. The lessons, the compiler and Step through work without internet.";
  if (kept()) status.textContent = ready;
  const progress = ({ detail: { done, total } }) => { status.textContent = `Downloading: ${done} of ${total} files`; };
  const save = h("button", { type: "button", class: "primary", onclick: async () => {
    save.disabled = true;
    document.addEventListener("learn-go-saving", progress);
    try {
      await (await local()).saveForOffline();
      try { localStorage.setItem("offline", state.go); } catch {}
      navigator.storage?.persist?.().catch(() => {});
      status.textContent = ready;
    } catch (err) {
      status.textContent = err.message;
    } finally {
      document.removeEventListener("learn-go-saving", progress);
      save.disabled = false;
    }
  } }, kept() ? "Check again" : "Download");
  const app = install && h("button", { type: "button", onclick: async () => {
    await install.prompt();
    install = null;
    app.remove();
  } }, "Install as an app");
  return h("section", { class: "panel" }, h("h2", {}, "Without internet"),
    h("p", {}, "Download the Go compiler and all that the lessons need, about 36 MB, once. The tutor and your account still need internet."),
    h("div", { class: "row" }, save, app), status);
}

async function settingsPage() {
  const s = await api("tutor");
  const status = h("p", {});
  const describeTutor = (t) => { status.textContent = t.ready ? `Ready. Key ${t.keyHint}, model ${t.model}, ${t.used} of ${t.dailyCap} questions used today.` : "Not set up yet."; };
  describeTutor(s);
  const update = async (body, done) => {
    try {
      Object.assign(s, await api("tutor", { method: "POST", body }));
      describeTutor(s);
      toast(done);
      return true;
    } catch (err) {
      toast(err.message);
    }
  };
  const key = h("input", { id: "key", type: "password", autocomplete: "off", placeholder: s.ready ? "Paste a new key to replace it" : "Paste your key" });
  const remove = h("button", { type: "button", hidden: !s.ready, onclick: async () => { if (confirm(STATIC ? "Remove the key from this browser?" : "Remove the key from this computer?") && await update({ key: "" }, "Key removed")) remove.hidden = true; } }, "Remove key");
  const keyForm = h("form", { onsubmit: async (e) => {
    e.preventDefault();
    if (!key.value.trim()) return key.focus();
    if (await update({ key: key.value }, "Key saved")) { key.value = ""; remove.hidden = false; loadModels(); }
  } }, h("label", { for: "key" }, "Gemini API key"), h("div", { class: "row" }, key, h("button", { type: "submit", class: "primary" }, "Save key"), remove));
  const model = h("select", { id: "model", onchange: () => update({ model: model.value }, "Model changed") }, h("option", { value: s.model }, s.model));
  const modelNote = h("p", { class: "soft" }, "");
  const loadModels = async () => {
    if (!s.ready) return;
    try {
      const { models } = await api("tutor/models");
      const ids = models.map((m) => m.id);
      const list = ids.includes(s.model) ? models : [{ id: s.model, name: s.model }, ...models];
      model.replaceChildren(...list.map((m) => h("option", { value: m.id }, m.name ? `${m.name} (${m.id})` : m.id)));
      model.value = s.model;
      modelNote.textContent = ids.includes(s.model) ? "The key works." : "The chosen model is not in your list. Choose another one.";
    } catch (err) {
      modelNote.textContent = err.message;
    }
  };
  const cap = h("input", { id: "cap", type: "number", min: "1", max: "1000" });
  cap.value = s.dailyCap;
  cap.addEventListener("change", () => update({ dailyCap: Number(cap.value) || 100 }, "Limit changed"));
  const goal = h("input", { id: "goal", type: "number", min: "10", max: "500", step: "5" });
  goal.value = state.summary.goal;
  goal.addEventListener("change", async () => {
    try {
      const { summary } = await api("goal", { method: "POST", body: { goal: Math.round(Number(goal.value)) || 30 } });
      setSummary(summary);
      goal.value = summary.goal;
      toast("Goal changed");
    } catch (err) { toast(err.message); }
  });
  loadModels();
  return (page("Settings", null,
    h("section", { class: "panel" }, h("h2", {}, "Tutor"), status,
      h("ol", {},
        h("li", {}, "Open ", h("a", { href: "https://aistudio.google.com/apikey", target: "_blank", rel: "noopener" }, "Google AI Studio"), " and sign in."),
        h("li", {}, "Create an API key. Do not add billing to its project: that is what keeps it free."),
        h("li", {}, "Copy the key and paste it here.")),
      h("div", { class: "stack" }, keyForm,
        h("div", {}, h("label", { for: "model" }, "Model"), model, modelNote),
        h("div", {}, h("label", { for: "cap" }, "Your own limit, in questions per day"), cap)),
      h("p", { class: "soft" }, STATIC ? "The key is kept only in this browser, and is sent only to Google. With a free key, Google may use your questions to improve its products." : "The key stays in your user settings on this computer, outside this folder, so it is never sent to GitHub. With a free key, Google may use your questions to improve its products.")),
    h("section", { class: "panel" }, h("h2", {}, "Daily goal"), h("label", { for: "goal" }, "XP per day"), goal,
      h("p", { class: "soft" }, "A lesson gives 10 XP, an exercise 25 and a quiz question 5.")),
    STATIC && offlinePanel()));
}

/* Search */

const dialog = document.getElementById("search");

function openSearch() {
  if (dialog.open) return;
  const list = h("ul");
  const input = h("input", { type: "search", "aria-label": "Search lessons", placeholder: "Search lessons, for example: slice" });
  let on = 0;
  let turn = 0;
  const mark = () => [...list.querySelectorAll("a")].forEach((a, i) => { a.classList.toggle("on", i === on); if (i === on) a.scrollIntoView({ block: "nearest" }); });
  input.addEventListener("input", async () => {
    const mine = ++turn;
    const q = input.value.trim();
    if (!q) return list.replaceChildren();
    try {
      const { hits } = await api("search?q=" + encodeURIComponent(q));
      if (mine !== turn) return;
      on = 0;
      list.replaceChildren(...(hits.length ? hits.map((x) => h("li", {}, h("a", { href: "#/lesson/" + x.lesson, onclick: () => dialog.close() }, x.title, h("small", {}, x.text)))) : [h("li", { class: "soft" }, "No lesson mentions that. Try another word.")]));
      mark();
    } catch (err) { toast(err.message); }
  });
  input.addEventListener("keydown", (e) => {
    const links = list.querySelectorAll("a");
    if (!links.length) return;
    if (e.key === "ArrowDown") on = (on + 1) % links.length;
    else if (e.key === "ArrowUp") on = (on - 1 + links.length) % links.length;
    else if (e.key === "Enter") return links[on].click();
    else return;
    e.preventDefault();
    mark();
  });
  dialog.replaceChildren(input, list);
  dialog.showModal();
  input.focus();
}
dialog.addEventListener("click", (e) => e.target === dialog && dialog.close());
addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openSearch(); }
});

/* Routing */

let turn = 0;

// swap changes the page with a short cross-fade where the browser can do it.
async function swap(change) {
  if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches || !main.firstElementChild) return change();
  const t = document.startViewTransition(change);
  t.ready.catch(() => {}); // a fade that is cut short is fine: the page has already changed
  // A page that is not on screen never fades, so the change must not wait for it.
  const timer = setTimeout(() => t.skipTransition(), 400);
  await t.updateCallbackDone.finally(() => clearTimeout(timer));
}

async function route() {
  const mine = ++turn;
  const [, name, id] = (location.hash || "#/").split("/");
  const pages = { "": home, playground, projects: projectsPage, checkpoint, review, reference, save: savePage, settings: settingsPage, account: accountPage };
  try {
    if (!state || name === "" || name === undefined) await loadState();
    if (mine !== turn) return;
    if (name !== "lesson") setLesson("");
    setExam(false);
    let view;
    if (name === "lesson" && id) view = await lessonPage(decodeURIComponent(id));
    else if (name === "project" && id) view = await projectPage(decodeURIComponent(id), { ask });
    else if (Object.hasOwn(pages, name || "")) view = await pages[name || ""]();
    else view = (page("Page not found", "That address does not exist.", h("a", { class: "button primary", href: "#/" }, "Go to the course")));
    if (mine !== turn) return; // a newer page is already loading
    await swap(() => main.replaceChildren(view));
  } catch (err) {
    if (mine !== turn) return;
    main.replaceChildren(page("This page could not open", err.message, h("button", { type: "button", class: "primary", onclick: route }, "Try again")));
  }
  drawTop();
  const title = main.querySelector("h1")?.textContent;
  document.title = title && name ? `${title} · Learn Go` : "Learn Go";
  scrollTo(0, 0);
  main.focus({ preventScroll: true });
}

addEventListener("hashchange", route);
drawTop();
route();
document.querySelector(".skip").addEventListener("click", (e) => { e.preventDefault(); main.focus(); });
