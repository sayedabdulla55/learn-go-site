// Keeps the public website working without internet. tools/publish.js fills in
// the two lines below. The newest files always come first: the saved ones are
// used only when the network does not answer.
const VERSION = "5e08bd9d912d";
const FILES = ["./","account.js","app.js","apple-touch-icon.png","audit.js","compiler.js","course-view.js","data/audits.json","data/audits/ascii-art-fs.json","data/audits/ascii-art-output.json","data/audits/ascii-art-reverse.json","data/audits/ascii-art.json","data/audits/go-reloaded.json","data/audits/lem-in.json","data/audits/linear-stats.json","data/audits/math-skills.json","data/audits/push-swap.json","data/audits/stock-exchange-sim.json","data/audits/tetris-optimizer.json","data/checkpoint.json","data/exercises.json","data/lessons/alphabet.json","data/lessons/append-and-make.json","data/lessons/argument-programs.json","data/lessons/ascii-art-banners.json","data/lessons/ascii-art-options.json","data/lessons/ascii-art-reverse.json","data/lessons/ascii-art-web.json","data/lessons/ascii-art.json","data/lessons/atoi.json","data/lessons/backtracking.json","data/lessons/basic-types.json","data/lessons/break-and-continue.json","data/lessons/calling-apis.json","data/lessons/changing-lists.json","data/lessons/changing-text.json","data/lessons/changing-trees.json","data/lessons/channels.json","data/lessons/combinations.json","data/lessons/constants.json","data/lessons/context.json","data/lessons/digits-and-bytes.json","data/lessons/doop.json","data/lessons/errors.json","data/lessons/factorial-and-power.json","data/lessons/find.json","data/lessons/finding-mistakes.json","data/lessons/first-slices.json","data/lessons/flags.json","data/lessons/for-loops.json","data/lessons/forum-data.json","data/lessons/forum-sessions.json","data/lessons/generics.json","data/lessons/go-reloaded.json","data/lessons/goroutines.json","data/lessons/graphs.json","data/lessons/groupie-tracker.json","data/lessons/guess-it.json","data/lessons/hello-world.json","data/lessons/how-this-works.json","data/lessons/if-and-else.json","data/lessons/input-lines.json","data/lessons/interfaces.json","data/lessons/json-api.json","data/lessons/json.json","data/lessons/lem-in.json","data/lessons/letters-in-a-circle.json","data/lessons/level-1-functions.json","data/lessons/level-1-programs.json","data/lessons/level-2-alphabets.json","data/lessons/level-2-loops.json","data/lessons/level-3-arguments.json","data/lessons/level-4-slices.json","data/lessons/level-4-strings.json","data/lessons/level-5-folds-and-sorting.json","data/lessons/level-6-linked-lists.json","data/lessons/level-7-trees.json","data/lessons/logging-in.json","data/lessons/maps.json","data/lessons/math-skills.json","data/lessons/math.json","data/lessons/measuring-trees.json","data/lessons/more-list-tools.json","data/lessons/more-quads.json","data/lessons/more-testing.json","data/lessons/mutexes.json","data/lessons/my-ls-long.json","data/lessons/my-ls-order.json","data/lessons/my-ls-recursive.json","data/lessons/net-cat-pieces.json","data/lessons/net-cat-server.json","data/lessons/nodes.json","data/lessons/number-bases.json","data/lessons/number-puzzles.json","data/lessons/options-and-calculators.json","data/lessons/os-args.json","data/lessons/other-packages.json","data/lessons/package-piscine.json","data/lessons/packages.json","data/lessons/panic-and-recover.json","data/lessons/passing-functions.json","data/lessons/picking-runes.json","data/lessons/pipes.json","data/lessons/pointer-puzzles.json","data/lessons/pointers.json","data/lessons/printf.json","data/lessons/printnbr.json","data/lessons/project-guessing-game.json","data/lessons/project-receipt.json","data/lessons/push-swap.json","data/lessons/quadchecker.json","data/lessons/quads.json","data/lessons/reading-files.json","data/lessons/reading-input.json","data/lessons/real-time-forum.json","data/lessons/results-and-scope.json","data/lessons/runes.json","data/lessons/scripts.json","data/lessons/search-trees.json","data/lessons/select.json","data/lessons/shell-commands.json","data/lessons/ship-it.json","data/lessons/shortener.json","data/lessons/slice-puzzles.json","data/lessons/social-network.json","data/lessons/sorting.json","data/lessons/splitting.json","data/lessons/stock-exchange-checker.json","data/lessons/stock-exchange-file.json","data/lessons/stock-exchange-planner.json","data/lessons/strings.json","data/lessons/structs.json","data/lessons/sudoku.json","data/lessons/switch.json","data/lessons/table-tests.json","data/lessons/task-list.json","data/lessons/tcp.json","data/lessons/testing-errors-and-slices.json","data/lessons/testing-text.json","data/lessons/tetris-pieces.json","data/lessons/tetris-square.json","data/lessons/text-editor.json","data/lessons/the-daily-routine.json","data/lessons/the-terminal.json","data/lessons/time.json","data/lessons/true-and-false.json","data/lessons/type-switches.json","data/lessons/variables.json","data/lessons/walking.json","data/lessons/web-pages.json","data/lessons/web-server.json","data/lessons/wget-download.json","data/lessons/wget-feedback.json","data/lessons/wget-mirror.json","data/lessons/what-is-git.json","data/lessons/word-frequency.json","data/lessons/worker-pools.json","data/lessons/wrapping-errors.json","data/lessons/writing-functions.json","data/lessons/writing-tests.json","data/lessons/your-github-repository.json","data/lessons/your-tools.json","data/lessons/ztail.json","data/questions.json","data/reference.json","data/search.json","data/state.json","explain.js","firebase-config.js","fonts/Go-Bold.woff2","fonts/Go-Italic.woff2","fonts/Go-Medium.woff2","fonts/Go-Mono-Bold.woff2","fonts/Go-Mono-Italic.woff2","fonts/Go-Mono.woff2","fonts/Go-Regular.woff2","fonts/README.txt","gemini.js","go/toolchain.json","go/wasm_exec.js","goruntime.js","goworker.js","grade.js","icon-192.png","icon-512.png","icon.svg","index.html","lab.js","lib/LICENSES.txt","lib/lib.js","local.js","manifest.webmanifest","memfs.js","mode.js","progress.js","project.js","projects.js","run.js","steplog.js","stepper.js","style.css","sync.js","theme.js","toolchain.js","tutor.js","util.js"];

const CACHE = "site-" + VERSION;
const base = new URL("./", self.location).href;
const saved = new Set(FILES.map((f) => new URL(f, base).href));

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // A few at a time, so the page that is open stays fast.
    const list = FILES.map((f) => new Request(new URL(f, base), { cache: "no-cache" }));
    while (list.length) await cache.addAll(list.splice(0, 12));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith("site-") && name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (e) => {
  const { request } = e;
  if (request.method !== "GET" || !request.url.startsWith(base)) return;
  const url = request.mode === "navigate" ? base : request.url.split(/[?#]/)[0];
  if (!saved.has(url)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const fresh = fetch(request).then((res) => {
      if (res.ok) e.waitUntil(cache.put(url, res.clone()));
      return res;
    });
    fresh.catch(() => {});
    const slow = new Promise((resolve) => setTimeout(resolve, 4000));
    try {
      const first = await Promise.race([fresh, slow]);
      if (first) return first;
    } catch {
      // No internet.
    }
    return (await cache.match(url)) ?? fresh;
  })());
});
