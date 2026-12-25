// Progress: lessons, exercises, quiz answers, XP and streaks. The local server
// keeps it in my-work/progress.json, the public website in the browser.

export const LESSON_XP = 10;
export const EXERCISE_XP = 25;
export const QUIZ_XP = 5;

// Spaced repetition: how many days until a question comes back.
const STEPS = [1, 3, 7, 16, 35];

// An exercise that was hard comes back too: after 3 days, then 10, then 30.
const PRACTICE = [3, 10, 30];
const HARD = 3; // this many tries make an exercise hard
const PER_DAY = 3; // so a day never asks for too much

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

// struggles finds the lessons where most went wrong, the hardest first. A
// lesson leaves the list when its exercises are solved again without help and
// its questions are answered right again.
export function struggles(p) {
  const lessons = new Map();
  const at = (id) => {
    const lesson = id.replace(/-(ex|q)-\d+$/, "");
    if (!lessons.has(lesson)) lessons.set(lesson, { lesson, looked: 0, tries: 0, open: 0, wrong: 0 });
    return lessons.get(lesson);
  };
  for (const [id, e] of Object.entries(p.exercises)) {
    if ((e.step ?? 0) > 0) continue; // solved again since then
    if (e.revealed) at(id).looked++;
    else if (!e.passed && (e.attempts ?? 0) > 1) at(id).open++;
    else if ((e.attempts ?? 0) >= HARD) at(id).tries++;
  }
  for (const [id, q] of Object.entries(p.quiz)) {
    if ((q.step ?? 0) < 2 && (q.wrong || (q.attempts > 0 && !q.correct))) at(id).wrong++;
  }
  const weight = (l) => l.looked * 3 + l.open * 3 + l.tries * 2 + l.wrong;
  return [...lessons.values()].filter((l) => weight(l) > 1).sort((a, b) => weight(b) - weight(a));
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
        if (e.revealed || e.attempts >= HARD) Object.assign(e, { step: 0, due: dayOf(addDays(this.now(), PRACTICE[0])) });
      }
    });
  }

  reveal(id) {
    if (this.p.exercises[id]?.passed || this.p.exercises[id]?.revealed) return;
    this.change((p) => { (p.exercises[id] ??= { attempts: 0 }).revealed = true; });
  }

  // practise records solving an exercise again, from the start and without help.
  practise(id, passed) {
    this.change((p) => {
      const e = (p.exercises[id] ??= { attempts: 0 });
      if (!passed) {
        Object.assign(e, { step: 0, due: dayOf(addDays(this.now(), 1)) });
        return;
      }
      e.step = (e.step ?? 0) + 1;
      // After the last time it is learned, and stays away.
      e.due = e.step < PRACTICE.length ? dayOf(addDays(this.now(), PRACTICE[e.step])) : "";
    });
  }

  // dueExercises lists the exercises to solve again today, the oldest first.
  dueExercises() {
    const today = dayOf(this.now());
    const when = (e) => {
      if (e.due !== undefined) return e.due;
      // Work from before this was counted: a solution that was looked at, or many tries.
      if (e.passed && (e.revealed || e.attempts >= HARD)) return dayOf(addDays(new Date(e.passed), PRACTICE[0]));
      return "";
    };
    return Object.entries(this.p.exercises).map(([id, e]) => [id, when(e)]).filter(([, due]) => due && due <= today)
      .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)).slice(0, PER_DAY).map(([id]) => id);
  }

  answer(id, correct) {
    this.change((p) => {
      const q = (p.quiz[id] ??= { correct: false, attempts: 0, step: 0, due: "" });
      const today = dayOf(this.now());
      const early = q.attempts > 0 && q.due > today;
      q.attempts++;
      if (!correct) {
        q.wrong = (q.wrong ?? 0) + 1;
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
    return { xp, today: days[dayOf(now)] ?? 0, goal, streak, longest, due: this.due().length + this.dueExercises().length };
  }
}
