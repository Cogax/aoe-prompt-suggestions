import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

test("wire errors, timeout, late reply and recovery", { timeout: 20000 }, async t => {
  const child = spawn(fileURLToPath(new URL("./bin/start", import.meta.url)));
  t.after(() => child.kill());
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const send = frame => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\n");
  async function read(method) {
    const packet = JSON.parse((await lines.next()).value);
    assert.equal(packet.method, method);
    return packet;
  }
  const row = { id: "sample", tool: "codex" };
  const result = { turn_id: "ok", mid_turn: false, text: 'Suggested next prompt: "Continue"' };
  const idle = () => send({ method: "session.status.changed", params: { session_id: row.id, to: "Idle" } });
  const list = await read("sessions.list");
  send({ id: list.id, result: { sessions: [row] } });
  const first = await read("sessions.last_turn.get");
  send({ id: first.id, error: { code: -1, data: { kind: "no_completed_turn" } } });
  child.stdin.write("invalid\n");
  send({ id: "unused", method: "unknown" });
  assert.equal((await read(undefined)).error.code, -32601);
  // A typed refusal must not schedule the one-second transient retry.
  await new Promise(resolve => setTimeout(resolve, 1300));
  send({ id: "barrier", method: "unknown" });
  assert.equal((await read(undefined)).id, "barrier");
  idle();
  const expired = await read("sessions.last_turn.get");
  const retry = await read("sessions.last_turn.get");
  assert.notEqual(retry.id, expired.id);
  send({ id: expired.id, result: { ...result, text: "Suggested next prompt: Stale" } });
  send({ id: retry.id, error: { code: -32603 } });
  const recovered = await read("sessions.last_turn.get");
  send({ id: recovered.id, result });
  const preview = await read("ui.state.set");
  assert.equal(preview.params.payload.text, "Continue");
  const insert = await read("ui.state.set");
  assert.equal(insert.params.payload.label, "Insert");
  assert.equal(insert.params.payload.draft_operation, undefined);
  child.stdin.end();
  assert.equal(await new Promise(resolve => child.once("close", resolve)), 0);
});
