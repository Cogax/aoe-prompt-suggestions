import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as tick } from "node:timers/promises";
import { createSuggestions, extract } from "./suggestions.mjs";

function turn(label) {
  return { turn_id: label, text: 'Done.\n\nSuggested next prompt: "' + label + '"', mid_turn: false };
}

async function setup(...tools) {
  const rows = tools.map(tool => ({ id: tool, tool }));
  const turns = new Map(tools.map(id => [id, turn("Next " + id)]));
  const entries = new Map(), calls = [], timers = [];
  const key = (sid, id) => sid + ":" + id;
  const plugin = createSuggestions(async (method, params) => {
    const k = key(params.session_id, params.id);
    calls.push({ method, ...params });
    switch (method) {
      case "sessions.list": return { sessions: rows };
      case "sessions.last_turn.get": return turns.get(params.session_id);
      case "ui.state.set": entries.set(k, params.payload); return {};
      case "ui.state.remove": entries.delete(k); return {};
      default: throw Error(method);
    }
  }, callback => timers.push(callback));
  await plugin.start();
  await tick();
  const entry = (sid, id = "insert") => entries.get(key(sid, id));
  const click = (session_id, text = "", method = entry(session_id).method, origin = "dashboard") =>
    plugin.notify(method, { session_id, origin, composer: { text } });
  const status = (session_id, to) => plugin.notify("session.status.changed", { session_id, to });
  const life = (session_id, kind, summary) => plugin.notify("session.lifecycle.changed", { session_id, kind, summary });
  return { turns, entries, entry, calls, timers, click, status, life };
}

test("extract the last suggestion, including before a footer and on the next line", () => {
  assert.equal(extract(turn("Review it.").text), "Review it.");
  assert.equal(extract('**Suggested next prompt:** “Run tests.”\n'), "Run tests.");
  assert.equal(extract('**Suggested next prompt**: Try again.'), "Try again.");
  assert.equal(extract(turn("x").text + "\nMore"), "x");
  assert.equal(extract('1. Suggested next prompt:No space\nFooter'), "No space");
  assert.equal(extract('Before. Suggested next prompt:\r\n\r\n“first\nsecond”\nFooter'), "first\nsecond");
  assert.equal(extract('Suggested next prompt: Old\nSuggested next prompt: New'), "New");
  assert.equal(extract('Suggested next prompt: "Run tests.\nUse "test" and stop."\nFooter'), 'Run tests.\nUse "test" and stop.');
  for (const bad of ["", "regular text", turn("").text, "Suggested next prompt:  "]) {
    assert.equal(extract(bad), undefined);
  }
});

test("all agents get independent buttons, including Main and unknown agents", async () => {
  const tools = ["main", "codex", "claude", "bifrost", "custom"];
  const h = await setup(...tools);
  assert.equal(h.entries.size, 2 * tools.length);
  for (const id of tools) {
    assert.equal(h.entry(id, "preview").text, "Next " + id);
    assert.equal(h.entry(id).draft_operation, undefined);
    h.click(id);
  }
  await tick();
  for (const id of tools) {
    const op = h.entry(id).draft_operation;
    assert.equal(op.text, "Next " + id);
    assert.equal(op.kind, "insert-text");
    assert.ok(op.id);
    h.click(id);
  }
  await tick();
  assert.equal(h.calls.filter(c => c.payload?.draft_operation).length, tools.length);
  assert.ok(!h.calls.some(c => /send|prompt|message/.test(c.method)));
  const old = h.entry("main").method;
  h.timers.forEach(clean => clean());
  for (const id of tools) {
    assert.equal(h.entry(id).label,"Insert");
    assert.equal(h.entry(id).draft_operation,undefined);
  }
  h.click("main", "", old);
  h.click("main", "existing draft");
  await tick();
  assert.equal(h.calls.filter(c => c.payload?.draft_operation).length, tools.length);
  h.click("main");
  await tick();
  assert.equal(h.entry("main").draft_operation.text, "Next main");
});

test("long suggestions fit the UI and retain their full draft", async () => {
  const h = await setup("main");
  const large = "界".repeat(5000);
  h.turns.set("main",turn(large));
  h.status("main","Idle");
  await tick();
  assert.ok(Buffer.byteLength(JSON.stringify(h.entry("main","preview"))) <= 8192);
  h.click("main");
  await tick();
  assert.ok(Buffer.byteLength(JSON.stringify(h.entry("main"))) <= 20480);
  assert.equal(h.entry("main").draft_operation.text,large);
});

test("escaped prompt text can use the full action budget", async () => {
  const h = await setup("main");
  const value = "a\\".repeat(6700);
  h.turns.set("main",turn(value));
  h.status("main","Idle");
  await tick();
  assert.equal(h.entry("main").disabled,false);
  h.click("main");
  await tick();
  const payload = h.entry("main");
  assert.equal(payload.draft_operation.text,value);
  assert.ok(Buffer.byteLength(JSON.stringify(payload)) <= 20 * 1024);
});

test("uninsertable prompts explain the limit without emitting an edit", async () => {
  const h = await setup("main");
  for (const value of ["x".repeat(16385), "Hi\u202E!", "\\".repeat(12000)]) {
    h.turns.set("main",turn(value));
    h.status("main","Idle");
    await tick();
    assert.equal(h.entry("main").label,"Insert");
    assert.equal(h.entry("main").disabled,true);
    h.click("main");
    await tick();
    assert.equal(h.entry("main").draft_operation,undefined);
  }
});

test("preserve drafts, reject wrong session, non-dashboard actions and stale clicks", async () => {
  const h = await setup("codex", "claude");
  const method = h.entry("codex").method;
  h.click("claude", "", method);
  h.click("codex", "", method, "socket");
  h.click("codex", "unsent");
  assert.equal(h.entry("codex", "preview").text, "Clear your draft first");
  h.turns.set("codex", turn("Another"));
  h.click("codex");
  await tick();
  assert.equal(h.entry("codex", "preview").text, "Another");
  h.click("codex", "", method);
  await tick();
  assert.ok(!h.calls.some(c => c.payload?.draft_operation));
});

test("ignore late replies, missing prompts, incomplete turns and deleted sessions", async () => {
  const h = await setup("codex");
  h.click("codex");
  h.status("codex", "Running");
  await tick();
  assert.equal(h.entries.size, 0);
  for (const response of [null, { ...turn("y"), mid_turn: true }, { ...turn("z"), text: "Done" }, () => Promise.reject(Error())]) {
    h.turns.set("codex", typeof response === "function" ? response() : response);
    h.status("codex", "Idle");
    await tick();
    assert.equal(h.entries.size, 0);
  }
  h.turns.set("codex", turn("Latest"));
  h.status("codex", "Idle");
  h.life("codex", "deleted");
  await tick();
  assert.equal(h.entries.size, 0);
  h.life("codex", "created", { id: "codex", tool: "codex" });
  await tick();
  assert.equal(h.entry("codex").tooltip, "Latest");
  h.life("codex", "archived");
  assert.equal(h.entries.size, 0);
});

test("an old expiry cannot erase a newer suggestion", async () => {
  const h = await setup("bifrost");
  h.click("bifrost");
  await tick();
  h.turns.set("bifrost", turn("Later"));
  h.status("bifrost", "Idle");
  await tick();
  h.timers[0]();
  assert.equal(h.entry("bifrost").tooltip, "Later");
});

test("Dock app token origin works, existing draft gets a temporary hint", async () => {
  const h = await setup("codex");
  const click = text => h.click("codex", text, h.entry("codex").method, "token");
  click("mine");
  h.timers.shift()();
  assert.equal(h.entry("codex", "preview").text, "Next codex");
  click("");
  await tick();
  assert.equal(h.entry("codex").draft_operation.text, "Next codex");
});

test("a cancelled follow-up does not offer an old answer again", async () => {
  const h = await setup("claude-code");
  h.status("claude-code", "Running");
  h.status("claude-code", "Idle");
  await tick();
  assert.equal(h.entries.size, 0);
});

test("ignore lifecycle actions supplied through the UI and excluded sessions", async () => {
  const reads = [], timers = [];
  let attempts = 0;
  const plugin = createSuggestions(async (method, params) => {
    if (method === "sessions.list") {
      if (++attempts === 1) throw Error("host starting");
      return { sessions: ["archived","snoozed","trashed"].map(key => ({ id: key, tool: "codex", [key]: true })) };
    }
    reads.push(params.session_id);
  }, fn => timers.push(fn));
  await plugin.start();
  await timers.shift()();
  plugin.notify("session.lifecycle.changed", { session_id: "x", kind: "created", origin: "token", summary: { id: "x", tool: "claude" } });
  plugin.notify("session.status.changed", { session_id: "x", to: "Idle" });
  assert.deepEqual(reads, []);
});

test("a socket click cannot read a turn or insert text", async () => {
  const h = await setup("codex");
  const count = h.calls.length;
  h.click("codex", "", h.entry("codex").method, "socket");
  await tick();
  assert.equal(h.calls.length, count);
});

test("a click must match both turn identity and text", async () => {
  for (const changed of [{ turn_id: "new" }, { text: turn("Revised").text }]) {
    const h = await setup("claude");
    const button = h.entry("claude");
    h.turns.set("claude", { ...h.turns.get("claude"), ...changed });
    h.click("claude");
    await tick();
    assert.notEqual(h.entry("claude").method, button.method);
    assert.ok(!h.calls.some(c => c.payload?.draft_operation));
  }
});

test("a transient read failure restores a preview without replaying a click", async () => {
  const h = await setup("bifrost");
  h.turns.set("bifrost", Promise.reject(Error("temporary")));
  h.click("bifrost");
  await tick();
  assert.equal(h.entries.size, 0);
  h.turns.set("bifrost", turn("Next bifrost"));
  h.timers.shift()();
  await tick();
  assert.equal(h.entry("bifrost").tooltip, "Next bifrost");
  assert.ok(!h.calls.some(c => c.payload?.draft_operation));
  h.turns.set("bifrost", Promise.reject(Error("temporary")));
  h.click("bifrost");
  await tick();
  h.life("bifrost", "deleted");
  const count = h.calls.length;
  h.timers.shift()();
  await tick();
  assert.equal(h.calls.length, count);
});

test("unchanged sessions avoid redundant calls and a hint cannot revive a snoozed session", async () => {
  const h = await setup("codex");
  const row = { id: "codex", tool: "codex" };
  const count = h.calls.length;
  h.life("codex", "renamed", row);
  h.status("codex", "Idle");
  await tick();
  assert.deepEqual(h.calls.slice(count).map(c => c.method), ["sessions.last_turn.get"]);
  h.click("codex", "existing");
  h.life("codex", "renamed", { ...row, snoozed: true });
  h.timers.shift()();
  await tick();
  assert.equal(h.entries.size, 0);
  h.status("codex", "Idle");
  await tick();
  assert.equal(h.entry("codex").tooltip, "Next codex");
});

test("a late failure cannot clear a newer preview or start a retry", async () => {
  const h = await setup("claude");
  let fail;
  h.turns.set("claude", new Promise((_, reject) => { fail = reject; }));
  h.click("claude");
  h.turns.set("claude", turn("Newest"));
  h.status("claude", "Idle");
  await tick();
  fail(Error("late"));
  await tick();
  assert.equal(h.entry("claude").tooltip, "Newest");
  assert.equal(h.timers.length, 0);
});

test("a failed read gets at most two retries", async () => {
  const h = await setup("bifrost");
  const before = h.calls.length;
  h.turns.set("bifrost", Promise.reject(Error("log unavailable")));
  h.status("bifrost", "Idle");
  await tick();
  for (let i = 0; i < 2; i++) {
    h.timers.shift()();
    await tick();
  }
  assert.equal(h.calls.slice(before).filter(c => c.method === "sessions.last_turn.get").length, 3);
  assert.equal(h.timers.length, 0);
  assert.equal(h.entries.size, 0);
});

test("overlapping wakeups share a session list and both previews recover", async () => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const previews = [];
  let lists = 0;
  const plugin = createSuggestions(async (method, params) => {
    if (method === "sessions.list") {
      lists++;
      return pending;
    }
    if (method === "sessions.last_turn.get") return turn(params.session_id);
    if (params.id === "preview") previews.push(params.payload.text);
  });
  for (const id of ["a", "b"]) {
    plugin.notify("session.status.changed", { session_id: id, to: "Idle" });
  }
  assert.equal(lists, 1);
  finish({ sessions: [{ id: "a", tool: "codex" }, { id: "b", tool: "bifrost" }] });
  await tick();
  assert.deepEqual(previews, ["a", "b"]);
});
