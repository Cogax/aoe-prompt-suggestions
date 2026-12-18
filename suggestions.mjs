import { randomUUID } from "node:crypto";

const excluded = ["archived", "snoozed", "trashed"];

export function extract(text) {
  if (typeof text !== "string") return;
  const marker = /Suggested next prompt(?:\*\*)?:(?:\*\*)?/giu;
  let start;
  for (const match of text.matchAll(marker)) start = match.index + match[0].length;
  if (start === undefined) return;
  const rest = text.slice(start).trimStart();
  const line = rest.split(/\r?\n/u, 1)[0].trim();
  // A quoted prompt may wrap. Ignore any footer after its closing quote.
  const closing = rest.startsWith('"') ? /"(?=[ \t]*(?:\r?\n|$))/u :
    rest.startsWith("“") ? /”(?=[ \t]*(?:\r?\n|$))/u : null;
  if (closing) {
    const body = rest.slice(1);
    const stop = body.search(closing);
    if (stop >= 0) return body.slice(0, stop).trim() || undefined;
  }
  return line || undefined;
}

function preview(text) {
  // The status payload includes the same string twice and must fit in 8 KiB.
  const chars = Array.from(text);
  return chars.length > 900 ? chars.slice(0, 900).join("") + "…" : text;
}

function insertion(method, text, id) {
  return {
    method, icon: "corner-down-left", disabled: true, label: "Inserting",
    draft_operation: { kind: "insert-text", text, id }
  };
}

function unavailable(method, text) {
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text.replace(/[\r\n\t]/gu, "")))
    return "Prompt contains hidden characters. Check the reply.";
  // The actual operation gets a fresh UUID of the same length on click.
  const action = insertion(method, text, "0".repeat(36));
  if (Buffer.byteLength(text) > 16 * 1024 || Buffer.byteLength(JSON.stringify(action)) > 20 * 1024)
    return "Prompt exceeds the composer limit. Copy it from the reply.";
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
    s.inserting = false;
    update(s, "preview");
    update(s, "insert");
  }

  function show(s) {
    const method = "suggest.insert." + randomUUID();
    const reason = unavailable(method, s.text);
    const tooltip = reason || preview(s.text);
    s.button = { method, label: "Insert", icon: "corner-down-left", tooltip, disabled: !!reason };
    update(s, "preview", { text: tooltip, tooltip });
    update(s, "insert", s.button);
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
      s.inserting = true;
      update(s, "preview");
      update(s, "insert", insertion(click, text, randomUUID()));
      // AoE polls every 500 ms after a click. Remove the edit before a later remount can replay it.
      later(() => {
        if (s.button?.method !== click) return;
        s.inserting = false;
        show(s);
      }, 1800);
      return;
    }
    if (s.button && s.turn === turn.turn_id && s.text === text) return;
    s.turn = turn.turn_id;
    s.text = text;
    s.inserting = false;
    show(s);
  }

  function track(row) {
    if (!row?.id) return;
    const old = sessions.get(row.id);
    if (excluded.some(key => row[key])) {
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
      // A snoozed session can wake without a lifecycle event. Recheck session visibility before reading.
      if (!s) {
        if (params.to === "Idle") start();
        return;
      }
      if (params.to === "Idle") refresh(s);
      else {
        if (params.to === "Running" && s.turn) s.used = s.turn;
        clear(s);
      }
    } else if (s?.button && !s.button.disabled && !s.inserting && method === s.button.method && s.turn !== s.used && ["dashboard", "token"].includes(params.origin)) {
      if (params.composer?.text !== "") {
        update(s, "preview", { text: "Clear your draft first", tooltip: s.button.tooltip });
        later(() => {
          if (s.button?.method === method && s.turn !== s.used)
            update(s, "preview", { text: s.button.tooltip, tooltip: s.button.tooltip });
        }, 3500);
        return;
      }
      refresh(s, method);
    }
  }
  return { start, notify };
}
