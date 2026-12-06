// The tutor panel.
import { h, api, markdown, toast, local } from "./util.js";
import { STATIC } from "./mode.js";
import { focus } from "./lab.js";

const panel = document.getElementById("tutor");
let messages = [];
let lesson = "";
let stop = null;
let built = null;
let opener = null;

export function setLesson(title) {
  if (title !== lesson) {
    Object.assign(focus, { task: "", code: () => "", output: "" });
  }
  lesson = title;
}

// During a practice exam the tutor stays closed.
let exam = false;
export function setExam(on) {
  exam = on;
  if (on) closeTutor();
}

export function toggleTutor() {
  if (exam) return toast("The tutor is closed during a checkpoint.");
  if (panel.hidden) openTutor();
  else closeTutor();
}

function closeTutor() {
  panel.hidden = true;
  document.body.classList.remove("tutoring");
  opener?.isConnected && opener.focus();
}

export async function openTutor() {
  if (panel.hidden) opener = document.activeElement;
  panel.hidden = false;
  document.body.classList.add("tutoring");
  built ||= build();
  await refresh();
}

export async function ask(text) {
  await openTutor();
  if (built.ready) send(text);
}

function build() {
  const talk = h("div", { class: "talk", "aria-live": "polite" });
  const box = h("textarea", { rows: 3, "aria-label": "Your question", placeholder: "Ask about Go or your code" });
  const button = h("button", { class: "primary", type: "submit" }, "Ask");
  const form = h("form", { onsubmit: (e) => {
    e.preventDefault();
    if (stop) return stop.abort();
    const text = box.value.trim();
    if (!text) return box.focus();
    box.value = "";
    send(text);
  } }, box, button);
  box.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (!stop) form.requestSubmit();
    }
  });
  const quick = h("div", { class: "quick" }, ["Give me a hint", "Explain this lesson simply", "Review my code", "Quiz me"].map((q) =>
    h("button", { type: "button", onclick: () => send(q) }, q)));
  const left = h("span", { class: "soft" });
  panel.replaceChildren(
    h("div", { class: "head" }, h("h2", {}, "Tutor"), left,
      h("button", { type: "button", class: "plain", onclick: () => { stop?.abort(); messages = []; talk.replaceChildren(); refresh(); } }, "Clear"),
      h("button", { type: "button", class: "plain", onclick: closeTutor }, "Close")),
    talk, quick, form);
  panel.addEventListener("keydown", (e) => e.key === "Escape" && closeTutor());
  return { talk, box, button, form, quick, left, ready: false };
}

async function refresh() {
  try {
    const s = await api("tutor");
    built.ready = s.ready;
    built.form.hidden = built.quick.hidden = !s.ready;
    built.left.textContent = s.ready ? `${Math.max(s.dailyCap - s.used, 0)} left today` : "";
    if (!s.ready) {
      built.talk.replaceChildren(h("p", {}, "The tutor needs a free Gemini key. It takes about two minutes."),
        h("a", { class: "button primary", href: "#/settings", onclick: closeTutor }, "Set up the tutor"));
    } else if (!messages.length) {
      built.talk.replaceChildren(h("p", { class: "soft" }, "Ask anything about Go. The tutor can see this lesson and the code you last edited. Do not share private information."));
      built.box.focus();
    }
  } catch (err) {
    built.talk.replaceChildren(h("p", { class: "it bad" }, err.message));
  }
}

async function send(text) {
  if (stop) return;
  if (!messages.length) built.talk.replaceChildren();
  messages.push({ role: "user", text });
  built.talk.append(h("div", { class: "me" }, text));
  const reply = h("div", { class: "it" }, h("span", { class: "soft" }, "Thinking…"));
  built.talk.append(reply);
  built.talk.scrollTop = built.talk.scrollHeight;
  built.button.textContent = "Stop";
  stop = new AbortController();
  const talkAtStart = messages;
  let answer = "";
  let failed = "";
  const draw = () => {
    const near = built.talk.scrollHeight - built.talk.scrollTop - built.talk.clientHeight < 120;
    reply.replaceChildren(markdown(answer));
    if (near) built.talk.scrollTop = built.talk.scrollHeight;
  };
  const take = (line) => {
    if (!line.trim()) return;
    const msg = JSON.parse(line);
    if (msg.error) failed = msg.error;
    else answer += msg.text;
  };
  const question = { messages, lesson, task: focus.task, code: focus.code(), output: focus.output };
  if (STATIC) {
    // The public website asks Gemini from the browser.
    try {
      for await (const part of (await local()).ask(question, stop.signal)) {
        answer += part;
        draw();
      }
    } catch (err) {
      failed = err.name === "AbortError" || stop.signal.aborted ? "Stopped." : err.message;
    }
  } else try {
    const res = await fetch("/api/tutor/ask", {
      method: "POST", signal: stop.signal,
      headers: { "Content-Type": "application/json", "X-Learn-Go": "1" },
      body: JSON.stringify(question),
    });
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let rest = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const lines = (rest + value).split("\n");
      rest = lines.pop();
      lines.forEach(take);
      if (answer) draw();
    }
    take(rest);
    if (!res.ok && !failed) failed = "The tutor could not answer.";
  } catch (err) {
    failed = err.name === "AbortError" ? "Stopped." : "The connection was lost. Try again.";
  }
  if (answer) draw();
  else reply.replaceChildren();
  if (failed) reply.append(h("p", { class: "it bad" }, failed));
  if (answer) talkAtStart.push({ role: "model", text: answer });
  else talkAtStart.pop(); // an unanswered question should not be sent again
  stop = null;
  built.button.textContent = "Ask";
  try {
    const s = await api("tutor");
    built.left.textContent = `${Math.max(s.dailyCap - s.used, 0)} left today`;
  } catch {}
}
