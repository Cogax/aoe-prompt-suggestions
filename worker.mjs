import { createInterface } from "node:readline";
import { createSuggestions } from "./suggestions.mjs";

const pending = new Map();
let serial = 0;
function send(frame) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\n");
}

function request(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++serial;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(method));
    }, 10000);
    pending.set(id, reply => {
      clearTimeout(timer);
      pending.delete(id);
      if (reply.error) reject(Object.assign(new Error(method), { kind: reply.error.data?.kind }));
      else resolve(reply.result);
    });
    send({ id, method, params });
  });
}

const plugin = createSuggestions(request);
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on("line", line => {
  let frame;
  try { frame = JSON.parse(line); } catch { return; }
  if (!frame?.method) pending.get(frame?.id)?.(frame);
  else if (frame.id != null) send({ id: frame.id, error: { code: -32601, message: "Method not found" } });
  else plugin.notify(frame.method, frame.params ?? {});
});
input.on("close", () => process.exit(0));
plugin.start();
