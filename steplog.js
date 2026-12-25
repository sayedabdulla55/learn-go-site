// readLog splits the log of a stepped program into its steps and the output
// that was printed before each of them.
export function readLog(log) {
  const steps = [];
  const output = [];
  const decoders = { 1: new TextDecoder(), 2: new TextDecoder() };
  const json = new TextDecoder();
  let limited = false;
  for (const e of log) {
    if (e.step) {
      const step = JSON.parse(json.decode(e.step));
      if (step.k === "limit") limited = true;
      else steps.push(step);
    } else {
      const text = decoders[e.fd].decode(e.bytes, { stream: true });
      const last = output.at(-1);
      if (last && last.fd === e.fd && last.at === steps.length) last.text += text;
      else if (text) output.push({ fd: e.fd, text, at: steps.length });
    }
  }
  return { steps, output, limited };
}
