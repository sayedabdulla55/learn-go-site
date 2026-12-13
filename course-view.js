// What the browser may see of a lesson, and searching the lessons. Used by the
// local server and by the public website.

// The wrong versions stay hidden too. The learner sees only what is wrong in each.
export function withoutSolution({ solution, buggy, ...exercise }) {
  return { ...exercise, mistakes: buggy.map(mistake) };
}

export const mistake = (code) => code.split("\n")[0].replace("// Mistake:", "").trim();

// forBrowser is a lesson without the solutions.
export function forBrowser(lesson) {
  return {
    ...lesson,
    blocks: lesson.blocks.map((b) => {
      return b.exercise ? { ...b, exercise: withoutSolution(b.exercise) } : b;
    }),
  };
}

// lessonDoc is the text of a lesson that search looks through.
export function lessonDoc(l) {
  const body = l.blocks.map((b) => [b.text, b.code, b.exercise?.title, b.exercise?.text].filter(Boolean).join("\n")).join("\n");
  return { id: l.id, title: l.title, summary: l.summary, body };
}

// searchDocs finds lessons that contain every word.
export function searchDocs(docs, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const all = (s) => words.every((w) => s.toLowerCase().includes(w));
  const titles = [];
  const bodies = [];
  for (const d of docs) {
    if (all(`${d.title} ${d.summary}`)) {
      titles.push({ lesson: d.id, title: d.title, text: d.summary });
      continue;
    }
    if (!all(d.body)) continue;
    const line = d.body.split("\n").find((x) => x.toLowerCase().includes(words[0])) ?? "";
    bodies.push({ lesson: d.id, title: d.title, text: line.replace(/[`*#>|[\]]+/g, "").trim().slice(0, 140) });
  }
  return [...titles, ...bodies].slice(0, 12);
}
