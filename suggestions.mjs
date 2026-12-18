import { randomUUID } from "node:crypto";

const agents = new Set(["codex", "claude", "claude-code", "bifrost"]);
const excluded = ["archived", "snoozed", "trashed"];

export function extract(text) {
  if (typeof text !== "string") return;
  const line = text.trimEnd().split("\n").pop().trim();
  const match = /^(?:\*\*)?Suggested next prompt(?:\*\*)?:(?:\*\*)?\s+(.+)$/iu.exec(line);
  if (!match) return;
  let value = match[1].trim();
  if (/^["“]/u.test(value)) {
    if (!/^(?:".+"|“.+”)$/u.test(value)) return;
    value = value.slice(1, -1).trim();
  }
  if (!value || value.length > 1000 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)) return;
  return value;
}

export function createSuggestions(request, later = setTimeout) {
  const sessions = new Map();
  const address = (session_id, id) => ({
    session_id, id, slot: id === "preview" ? "composer-status" : "composer-action"
  });
  function update(s, id, payload) {
    const params = address(s.id, id);
    const method = payload ? "ui.state.set" : "ui.state.remove";
    if (payload) params.payload = payload;
    request(method, params).catch(() => console.error("Prompt suggestions: UI update failed", method));
  }

  function clear(s) {
    s.revision++;
    if (!s.button) return;
    s.button = null;
    s.text = undefined;
    update(s, "preview");
    update(s, "insert");
  }

  async function refresh(s, click, retries = 2) {
    const revision = ++s.revision;
    let turn;
    try {
      turn = await request("sessions.last_turn.get", { session_id: s.id });
    } catch (error) {
      if (revision !== s.revision) return;
      clear(s);
      // An event log failure or timeout has no kind. Retry the preview, never the click.
      if (!error?.kind && retries > 0) {
        const cleared = s.revision;
        later(() => {
          if (s.revision === cleared) refresh(s, undefined, retries - 1);
        }, 1000);
      }
      return;
    }
    if (revision !== s.revision) return;
    const text = extract(turn?.text);
    if (!turn?.turn_id || turn.mid_turn !== false || !text || turn.turn_id === s.used) {
      clear(s);
      return;
    }
    if (click && s.button?.method === click && s.turn === turn.turn_id && s.text === text) {
      s.used = turn.turn_id;
      update(s, "preview");
      update(s, "insert", {
        ...s.button, disabled: true, label: "Inserting",
        draft_operation: { kind: "insert-text", text, id: randomUUID() }
      });
      // AoE polls every 500 ms after a click. Remove the edit before a later remount can replay it.
      later(() => { if (s.button?.method === click) clear(s); }, 1800);
      return;
    }
    if (s.button && s.turn === turn.turn_id && s.text === text) return;
    s.turn = turn.turn_id;
    s.text = text;
    s.button = { method: "suggest.insert." + randomUUID(), label: "Insert", icon: "corner-down-left", tooltip: text };
    update(s, "preview", { text, tooltip: text });
    update(s, "insert", s.button);
  }

  function track(row) {
    if (!row?.id) return;
    const old = sessions.get(row.id);
    if (!agents.has(row.tool) || excluded.some(key => row[key])) {
      if (old) clear(old);
      sessions.delete(row.id);
      return;
    }
    if (old) return;
    const s = { id: row.id, revision: 0 };
    sessions.set(s.id, s);
    refresh(s);
  }

  let listing = false;
  async function start() {
    if (listing) return;
    listing = true;
    try {
      const { sessions: rows } = await request("sessions.list", { exclude: excluded });
      for (const row of rows) track(row);
    } catch {
      later(start, 5000);
    } finally {
      listing = false;
    }
  }

  function notify(method, params) {
    // Dashboard actions cannot declare themselves to be lifecycle events.
    if (params.origin && method.startsWith("session.")) return;
    const sid = params.session_id;
    const s = sessions.get(sid);
    if (method === "session.lifecycle.changed") {
      if (["deleted", "archived", "trashed"].includes(params.kind)) {
        if (s) clear(s);
        sessions.delete(sid);
      } else if (params.summary?.id === sid) track(params.summary);
    } else if (method === "session.status.changed") {
      // A snoozed session can wake without a lifecycle event. Check the agent before reading.
      if (!s) {
        if (params.to === "Idle") start();
        return;
      }
      if (params.to === "Idle") refresh(s);
      else {
        if (params.to === "Running" && s.turn) s.used = s.turn;
        clear(s);
      }
    } else if (s?.button && method === s.button.method && s.turn !== s.used && ["dashboard", "token"].includes(params.origin)) {
      if (params.composer?.text !== "") {
        update(s, "preview", { text: "Clear your draft first", tooltip: s.text });
        later(() => {
          if (s.button?.method === method && s.turn !== s.used)
            update(s, "preview", { text: s.text, tooltip: s.text });
        }, 3500);
        return;
      }
      refresh(s, method);
    }
  }
  return { start, notify };
}
