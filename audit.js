// Decides whether a whole project passes one check of its audit. Where many
// answers are right, a judge follows what the program printed.
import { compare, lines } from "./grade.js";

const rows = (s) => s.replaceAll("\r\n", "\n").replace(/\n+$/, "").split("\n");

/* tetris-optimizer: every piece once, whole, in a square with the right number of empty places. */

function tetris(out, check, { dots }) {
  const pieces = rows(Object.values(check.files)[0]).join("\n").split(/\n\s*\n/).filter((p) => p.trim()).map((p) => shape(p.split("\n"), "#"));
  const grid = lines(out);
  if (!grid.length) return "The program printed nothing.";
  if (grid[0].startsWith("ERROR")) return "The program printed ERROR, but this file is right.";
  if (grid.some((r) => r.length !== grid.length)) return `The result must be a square. It has ${grid.length} lines, and the first one is ${grid[0].length} wide.`;
  const letters = [...new Set(grid.join("").replaceAll(".", ""))].sort();
  if (letters.length !== pieces.length) return `The file has ${pieces.length} tetrominoes, and the result shows ${letters.length} different letters.`;
  for (const [i, p] of pieces.entries()) {
    const letter = String.fromCharCode(65 + i);
    if (shape(grid, letter) !== p) return `Tetromino ${letter} does not have the shape that it has in the file.`;
  }
  const empty = grid.join("").split(".").length - 1;
  if (empty !== dots) return `There are ${empty} empty places, and the smallest square has ${dots}.`;
  return "";
}

// shape lists where a letter is, counted from its own corner.
function shape(grid, letter) {
  const at = [];
  grid.forEach((r, y) => [...r].forEach((c, x) => { if (c === letter) at.push([y, x]); }));
  const top = Math.min(...at.map(([y]) => y));
  const left = Math.min(...at.map(([, x]) => x));
  return at.map(([y, x]) => `${y - top},${x - left}`).join(" ");
}

/* lem-in: follow every ant. */

function lemIn(out, check, { turns }) {
  const farm = { ants: 0, start: "", end: "", rooms: new Set(), tunnels: new Set() };
  let next = "";
  for (const l of rows(Object.values(check.files)[0]).map((x) => x.trim())) {
    const room = /^([^\s#L-][^\s-]*) -?\d+ -?\d+$/.exec(l)?.[1];
    if (!farm.ants && /^\d+$/.test(l)) farm.ants = Number(l);
    else if (l === "##start" || l === "##end") next = l.slice(2);
    else if (l.startsWith("#") || !l) continue;
    else if (room) {
      farm.rooms.add(room);
      if (next) farm[next] = room;
      next = "";
    } else if (l.includes("-")) farm.tunnels.add(l).add(l.split("-").reverse().join("-"));
  }
  const all = lines(out);
  if (!all.length) return "The program printed nothing.";
  if (all[0].startsWith("ERROR")) return `The program printed ${all[0]}, but this farm is right.`;
  if (!all.some((l) => l.trim() === String(farm.ants))) return "The program must print the farm first, and then the moves.";
  const moves = all.slice(all.findLastIndex((l) => !/^(L\d+-\S+ ?)+$/.test(l)) + 1);
  if (!moves.length) return "There are no moves in the output. A move looks like L1-room.";
  const place = Array(farm.ants + 1).fill(farm.start);
  for (const [n, line] of moves.entries()) {
    const turn = `Turn ${n + 1}: `;
    const used = new Set();
    const moved = new Set();
    for (const move of line.trim().split(/\s+/)) {
      const [, id, room] = /^L(\d+)-(\S+)$/.exec(move);
      const ant = Number(id);
      if (ant < 1 || ant > farm.ants) return `${turn}there is no ant ${ant}.`;
      if (moved.has(ant)) return `${turn}ant ${ant} moves twice.`;
      moved.add(ant);
      if (!farm.rooms.has(room)) return `${turn}there is no room ${room}.`;
      const tunnel = [place[ant], room].join("-");
      if (!farm.tunnels.has(tunnel)) return `${turn}ant ${ant} goes from ${place[ant]} to ${room}, and there is no tunnel.`;
      const both = [place[ant], room].sort().join("-");
      if (used.has(both)) return `${turn}two ants use the tunnel ${tunnel}.`;
      used.add(both);
      place[ant] = room;
    }
    const full = new Map();
    for (let ant = 1; ant <= farm.ants; ant++) {
      if (place[ant] === farm.start || place[ant] === farm.end) continue;
      if (full.has(place[ant])) return `${turn}ants ${full.get(place[ant])} and ${ant} are both in room ${place[ant]}.`;
      full.set(place[ant], ant);
    }
  }
  const late = place.findIndex((p, ant) => ant > 0 && p !== farm.end);
  if (late > 0) return `Ant ${late} never reaches the end. It stays in ${place[late]}.`;
  if (turns && moves.length > turns) return `It took ${moves.length} turns, and ${turns} are enough.`;
  return "";
}

/* push-swap: do what the instructions say. */

function pushSwap(out, check, { less }) {
  const a = check.args.join(" ").trim().split(/\s+/).map(Number);
  const b = [];
  const swap = (s) => { if (s.length > 1) [s[0], s[1]] = [s[1], s[0]]; };
  const turn = (s) => { if (s.length) s.push(s.shift()); };
  const back = (s) => { if (s.length) s.unshift(s.pop()); };
  const does = {
    pa: () => { if (b.length) a.unshift(b.shift()); }, pb: () => { if (a.length) b.unshift(a.shift()); },
    sa: () => swap(a), sb: () => swap(b), ss: () => { swap(a); swap(b); },
    ra: () => turn(a), rb: () => turn(b), rr: () => { turn(a); turn(b); },
    rra: () => back(a), rrb: () => back(b), rrr: () => { back(a); back(b); },
  };
  const list = lines(out);
  for (const [i, op] of list.entries()) {
    if (!Object.hasOwn(does, op)) return `Line ${i + 1} is not an instruction: ${op.slice(0, 40)}`;
    does[op]();
  }
  if (b.length) return `After the instructions, stack b still has ${b.length} ${b.length === 1 ? "number" : "numbers"}.`;
  if (a.some((v, i) => i > 0 && a[i - 1] > v)) return `After the instructions, stack a is not sorted: ${a.slice(0, 12).join(" ")}${a.length > 12 ? " …" : ""}`;
  if (less && list.length >= less) return `It took ${list.length} instructions, and it must be less than ${less}.`;
  return "";
}

/* stock-exchange-sim: do the plan again with the stock of the file. */

function stock(out, check, { goal, min, last }, written) {
  const [file, config] = Object.entries(check.files)[0];
  const have = new Map();
  const processes = new Map();
  const amounts = (s) => s.split(";").filter(Boolean).map((x) => x.split(":")).map(([name, n]) => [name, Number(n)]);
  for (const l of rows(config).map((x) => x.trim())) {
    if (!l || l.startsWith("#") || l.startsWith("optimize:")) continue;
    const p = /^([^:]+):\(([^)]*)\):\(([^)]*)\):(\d+)$/.exec(l);
    if (p) processes.set(p[1], { needs: amounts(p[2]), gives: amounts(p[3]), delay: Number(p[4]) });
    else have.set(l.split(":")[0], Number(l.split(":")[1]));
  }
  const plan = lines(out).map((l) => /^\s*(\d+):(\S+)$/.exec(l)).filter(Boolean).map((m) => ({ cycle: Number(m[1]), name: m[2] }));
  if (!plan.length) return "There are no steps in the output. A step looks like 10:build_product.";
  const add = (list, sign) => { for (const [name, n] of list) have.set(name, (have.get(name) ?? 0) + sign * n); };
  let running = [];
  let now = 0;
  const until = (cycle) => {
    for (const r of running.filter((x) => x.end <= cycle)) add(r.gives, 1);
    running = running.filter((x) => x.end > cycle);
  };
  for (const s of plan) {
    const p = processes.get(s.name);
    if (!p) return `There is no process ${s.name} in the file.`;
    if (s.cycle < now) return `${s.cycle}:${s.name} comes after a step of cycle ${now}. The steps must be in order.`;
    now = s.cycle;
    until(now);
    const short = p.needs.find(([name, n]) => (have.get(name) ?? 0) < n);
    if (short) return `At ${s.cycle}:${s.name} there is not enough ${short[0]}: it needs ${short[1]}, and there is ${have.get(short[0]) ?? 0}.`;
    add(p.needs, -1);
    running.push({ end: now + p.delay, gives: p.gives });
  }
  const end = Math.max(...running.map((r) => r.end));
  until(end);
  if ((have.get(goal) ?? 0) < min) return `At the end there is ${have.get(goal) ?? 0} ${goal}, and there should be at least ${min}.`;
  if (last && end > last) return `The plan ends at cycle ${end}, and it can end by ${last}.`;
  const log = written?.[file + ".log"];
  if (!log) return `The program did not write ${file}.log.`;
  const steps = rows(log).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  if (steps.join() !== plan.map((s) => `${s.cycle}:${s.name}`).join()) return `The steps in ${file}.log are not the steps that the program printed.`;
  return "";
}

const JUDGES = { tetris, "lem-in": lemIn, "push-swap": pushSwap, stock };
export const judges = Object.keys(JUDGES);

// judge says what is wrong with one finished run, or returns "".
export function judge(check, result) {
  if (result.timedOut) return "The program ran too long and was stopped.";
  if (/^(panic|fatal error): /m.test(result.stderr)) return "The program crashed.\n" + result.stderr.trim().split("\n")[0];
  const out = result.stdout;
  const full = (s) => s.split("\n").filter((l) => l.trim()).join("\n");
  let wrong = "";
  if (check.output !== null) {
    if (check.match === "loose") wrong = compare(full(check.output), full(out));
    else if (check.match === "contains") {
      // Every line must be there, in this order. Others may stand between them.
      const got = out.split("\n").map((l) => l.trim());
      let at = -1;
      const missing = lines(check.output).map((l) => l.trim()).filter(Boolean).find((l) => (at = got.indexOf(l, at + 1)) < 0);
      if (missing) wrong = `This line is missing, or it is in the wrong place: ${missing}`;
    } else if (check.match === "starts") wrong = out.trimStart().startsWith(check.output.trim()) ? "" : `The output must start with: ${check.output.trim()}\nYou got: ${out.trim().slice(0, 100) || "nothing"}`;
    else wrong = compare(check.output, out);
  }
  if (!wrong && check.judge) wrong = JUDGES[check.judge.name](out, check, check.judge, result.files);
  for (const [name, text] of Object.entries(check.wrote)) {
    const got = result.files?.[name];
    wrong ||= got === undefined ? `The program did not write the file ${name}.` : got === null ? `${name} is not text.` : compare(text, got).replace(/^./, (c) => `In ${name}: ${c.toLowerCase()}`);
  }
  return wrong;
}
