// Progress: lessons, exercises, quiz answers, XP and streaks. The local server
// keeps it in my-work/progress.json, the public website in the browser.

export const LESSON_XP = 10;
export const EXERCISE_XP = 25;
export const QUIZ_XP = 5;

// Spaced repetition: how many days until a question comes back.
const STEPS = [1, 3, 7, 16, 35];

const pad = (n) => String(n).padStart(2, "0");
export const dayOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12);
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

export const emptyProgress = () => ({ version: 1, last: "", goal: 30, lessons: {}, exercises: {}, quiz: {}, checkpoints: [], days: {} });

// cleanProgress keeps only the parts of saved progress that make sense.
export function cleanProgress(p) {
  if (!isObject(p)) throw new Error("not progress");
  const entries = (v) => Object.entries(isObject(v) ? v : {});
  const table = (v) => Object.fromEntries(entries(v).filter(([, x]) => isObject(x)));
  return {
    version: 1,
    last: typeof p.last === "string" ? p.last : "",
    goal: Number.isInteger(p.goal) && p.goal > 0 ? p.goal : 30,
    lessons: table(p.lessons),
    exercises: table(p.exercises),
    quiz: table(p.quiz),
    checkpoints: Array.isArray(p.checkpoints) ? p.checkpoints.filter(isObject) : [],
    days: Object.fromEntries(entries(p.days).filter(([k, v]) => /^\d{4}-\d\d-\d\d$/.test(k) && Number.isFinite(v))),
  };
}

// mergeProgress joins the progress of two devices. Nothing that was earned is
// lost: a lesson or exercise done on either side counts. Where the two disagree
// on a setting, the winner's value is kept.
export function mergeProgress(base, winner) {
  const a = cleanProgress(base);
  const b = cleanProgress(winner);
  const ids = (x, y) => new Set([...Object.keys(x), ...Object.keys(y)]);
  const earliest = (x, y) => (x && y ? (x < y ? x : y) : x || y);
  const out = { ...b, lessons: {}, exercises: {}, quiz: {}, days: {} };
  for (const id of ids(a.lessons, b.lessons)) {
    const x = a.lessons[id] ?? {};
    const y = b.lessons[id] ?? {};
    const l = { ...x, ...y };
    const done = earliest(x.done, y.done);
    if (done) l.done = done;
    if (!y.notes && x.notes) l.notes = x.notes;
    out.lessons[id] = l;
  }
  for (const id of ids(a.exercises, b.exercises)) {
    const x = a.exercises[id] ?? {};
    const y = b.exercises[id] ?? {};
    const e = { ...x, ...y, attempts: Math.max(x.attempts ?? 0, y.attempts ?? 0) };
    const passed = earliest(x.passed, y.passed);
    if (passed) e.passed = passed;
    if (x.revealed || y.revealed) e.revealed = true;
    out.exercises[id] = e;
  }
  for (const id of ids(a.quiz, b.quiz)) {
    const x = a.quiz[id];
    const y = b.quiz[id];
    out.quiz[id] = !y || (x && (x.attempts ?? 0) > (y.attempts ?? 0)) ? x : y;
  }
  const seen = new Set();
  out.checkpoints = [...b.checkpoints, ...a.checkpoints].filter((c) => {
    const key = JSON.stringify([c.date, c.level, c.of, c.minutes]);
    return !seen.has(key) && seen.add(key);
  }).sort((x, y) => String(x.date).localeCompare(String(y.date)));
  for (const day of ids(a.days, b.days)) out.days[day] = Math.max(a.days[day] ?? 0, b.days[day] ?? 0);
  return out;
}

export class Progress {
  // persist is called after every change.
  constructor(p, { now = () => new Date(), persist } = {}) {
    this.p = p;
    this.now = now;
    if (persist) this.persist = persist;
  }

  persist() {}

  change(fn) {
    fn(this.p);
    this.persist(this.p);
  }

  #award(xp) {
    const d = dayOf(this.now());
    this.p.days[d] = (this.p.days[d] ?? 0) + xp;
  }

  visit(id) {
    if (this.p.last !== id) this.change((p) => { p.last = id; });
  }

  finishLesson(id) {
    if (this.p.lessons[id]?.done) return;
    this.change((p) => {
      (p.lessons[id] ??= {}).done = this.now().toISOString();
      this.#award(LESSON_XP);
    });
  }

  setNotes(id, notes) {
    this.change((p) => { (p.lessons[id] ??= {}).notes = notes; });
  }

  setGoal(n) {
    this.change((p) => { p.goal = Math.min(Math.max(n, 10), 500); });
  }

  finishCheckpoint(result) {
    this.change((p) => { p.checkpoints.push({ date: this.now().toISOString(), ...result }); });
  }

  // Solving an exercise after seeing the solution earns no points.
  attempt(id, passed) {
    this.change((p) => {
      const e = (p.exercises[id] ??= { attempts: 0 });
      e.attempts = (e.attempts ?? 0) + 1;
      if (passed && !e.passed) {
        e.passed = this.now().toISOString();
        if (!e.revealed) this.#award(EXERCISE_XP);
      }
    });
  }

  reveal(id) {
    if (this.p.exercises[id]?.passed || this.p.exercises[id]?.revealed) return;
    this.change((p) => { (p.exercises[id] ??= { attempts: 0 }).revealed = true; });
  }

  answer(id, correct) {
    this.change((p) => {
      const q = (p.quiz[id] ??= { correct: false, attempts: 0, step: 0, due: "" });
      const today = dayOf(this.now());
      const early = q.attempts > 0 && q.due > today;
      q.attempts++;
      if (!correct) {
        q.step = 0;
        q.due = today;
        return;
      }
      if (!q.correct) {
        q.correct = true;
        this.#award(QUIZ_XP);
      }
      if (early) return; // practising ahead of time does not push the review further away
      q.due = dayOf(addDays(this.now(), STEPS[Math.min(q.step, STEPS.length - 1)]));
      q.step++;
    });
  }

  due() {
    const today = dayOf(this.now());
    return Object.entries(this.p.quiz).filter(([, q]) => q.due && q.due <= today).map(([id]) => id);
  }

  summary() {
    const { days, goal } = this.p;
    const now = this.now();
    const has = (d) => (days[dayOf(d)] ?? 0) > 0;
    // Today may still be empty without breaking the streak.
    let streak = 0;
    for (let d = has(now) ? addDays(now, 0) : addDays(now, -1); has(d); d = addDays(d, -1)) streak++;
    let longest = 0;
    for (const [key, xp] of Object.entries(days)) {
      const start = new Date(key + "T12:00:00");
      if (xp <= 0 || has(addDays(start, -1))) continue;
      let n = 0;
      while (has(addDays(start, n))) n++;
      longest = Math.max(longest, n);
    }
    const xp = Object.values(days).reduce((a, b) => a + b, 0);
    return { xp, today: days[dayOf(now)] ?? 0, goal, streak, longest, due: this.due().length };
  }
}
