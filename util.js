import { marked, DOMPurify, goLanguage, highlightCode, tagHighlighter, tags as t } from "./lib/lib.js";
import { STATIC } from "./mode.js";

// On the public website, local.js answers instead of the server.
// After the first time it answers at once, so what was typed right before the
// page closes can still be saved.
let loaded = null;
export const local = () => loaded ?? import("./local.js").then((m) => (loaded = m));

// shown flattens the children of an element and leaves out the empty ones.
const shown = (children) => children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false);

// fill replaces everything inside an element.
export const fill = (el, ...children) => el.replaceChildren(...shown(children));

// h builds an element. Text is always inserted as text, never as HTML.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...shown(children));
  return el;
}

export class Offline extends Error {}

export async function api(path, { method = "GET", body, signal, keepalive } = {}) {
  if (STATIC) return (await local()).handle(method, path, body);
  let res;
  try {
    res = await fetch("/api/" + path, {
      method, signal, keepalive,
      headers: { "X-Learn-Go": "1", ...(body !== undefined && { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    offline(true);
    throw new Offline("Learn Go is not running. Open “Start Learn Go” in your folder, then try again.");
  }
  offline(false);
  const data = await res.json().catch(() => ({ error: "The answer could not be read." }));
  if (!res.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}

// buildProgram compiles code. It returns { wasm } or the compiler's messages.
export async function buildProgram(body) {
  if (STATIC) return (await local()).build(body);
  let res;
  try {
    res = await fetch("/api/build", { method: "POST", headers: { "Content-Type": "application/json", "X-Learn-Go": "1" }, body: JSON.stringify(body) });
  } catch {
    offline(true);
    throw new Offline("Learn Go is not running. Open “Start Learn Go” in your folder, then try again.");
  }
  offline(false);
  if (res.ok && res.headers.get("Content-Type") === "application/wasm") return { wasm: await res.arrayBuffer() };
  const data = await res.json().catch(() => ({ error: "The answer could not be read." }));
  if (!res.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}

let wasOffline = false;
function offline(now) {
  if (now === wasOffline) return;
  wasOffline = now;
  notice(now ? "Learn Go is not running. Open “Start Learn Go” in your folder to continue." : "");
}

export function notice(text) {
  const el = document.getElementById("alert");
  el.textContent = text;
  el.hidden = !text;
}

export function toast(text) {
  const el = h("div", {}, text);
  document.getElementById("toast").append(el);
  setTimeout(() => el.remove(), 3500);
}

export const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

const highlighter = tagHighlighter([
  { tag: [t.keyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword, t.operatorKeyword], class: "hl-k" },
  { tag: [t.string, t.character, t.special(t.string)], class: "hl-s" },
  { tag: t.comment, class: "hl-c" },
  { tag: [t.number, t.bool, t.null], class: "hl-n" },
  { tag: t.typeName, class: "hl-t" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.function(t.definition(t.variableName))], class: "hl-f" },
]);

function paint(code) {
  const out = document.createDocumentFragment();
  highlightCode(code, goLanguage.parser.parse(code), highlighter,
    (text, cls) => out.append(cls ? h("span", { class: cls }, text) : text),
    () => out.append("\n"));
  return out;
}

// codeLines colours a program and returns it as one piece for each line.
export function codeLines(code) {
  code = code.replace(/\n$/, "");
  const lines = [document.createDocumentFragment()];
  highlightCode(code, goLanguage.parser.parse(code), highlighter,
    (text, cls) => lines.at(-1).append(cls ? h("span", { class: cls }, text) : text),
    () => lines.push(document.createDocumentFragment()));
  return lines;
}

// snippet is a read-only code block with a copy button.
export function snippet(code, lang) {
  code = code.replace(/\n$/, "");
  const copy = h("button", { type: "button", onclick: async () => {
    try {
      await navigator.clipboard.writeText(code);
      copy.textContent = "Copied";
    } catch {
      copy.textContent = "Press Ctrl+C";
      getSelection().selectAllChildren(body);
    }
    setTimeout(() => (copy.textContent = "Copy"), 1800);
  } }, "Copy");
  const body = h("code", {}, lang === "go" ? paint(code) : code);
  return h("div", { class: "snippet" }, h("pre", { tabindex: "0" }, body), copy);
}

marked.use({ gfm: true });

// markdown renders trusted lessons and untrusted tutor answers the same safe way.
export function markdown(text) {
  const el = h("div", { class: "prose" });
  el.innerHTML = DOMPurify.sanitize(marked.parse(text), {
    ALLOWED_TAGS: ["p", "a", "em", "strong", "code", "pre", "ul", "ol", "li", "h1", "h2", "h3", "h4", "blockquote", "table", "thead", "tbody", "tr", "th", "td", "br", "hr", "del"],
    ALLOWED_ATTR: ["href", "class", "start"],
    ALLOWED_URI_REGEXP: /^https?:/i,
  });
  for (const pre of el.querySelectorAll("pre")) {
    const code = pre.querySelector("code");
    if (code) pre.replaceWith(snippet(code.textContent, /language-(\w+)/.exec(code.className)?.[1]));
  }
  for (const a of el.querySelectorAll("a[href^=http]")) {
    a.target = "_blank";
    a.rel = "noopener noreferrer";
  }
  return el;
}

// inline renders one line that may contain `code`.
export function inline(text) {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/).filter(Boolean).map((s) => (s.length > 2 && s.startsWith("`") ? h("code", {}, s.slice(1, -1)) : s.length > 4 && s.startsWith("**") ? h("strong", {}, s.slice(2, -2)) : s));
}
