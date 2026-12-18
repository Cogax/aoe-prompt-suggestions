# Prompt suggestions for Agent of Empires

Turn a suggested follow-up into an editable draft in the [Agent of Empires](https://github.com/agent-of-empires/agent-of-empires) dashboard. The plugin works with all built-in and custom agents in structured chats.

## Install

On the machine running [AoE 1.29 or later in the 1.x series](https://github.com/agent-of-empires/agent-of-empires/releases/tag/v1.29.0), run this command.

```sh
aoe plugin install gh:Cogax/aoe-prompt-suggestions
```

Review the [permissions](#permissions-and-limits) when prompted. The worker uses a POSIX shell and [Node.js](https://nodejs.org/). [AoE](https://github.com/agent-of-empires/agent-of-empires/blob/v1.29.0/docs/plugins.md) can download Node.js on macOS and Linux if needed.

## Use a suggestion

In a structured chat, hover over the preview to read the suggestion. With the message box empty, click **Insert**. Edit the draft and send it yourself.

The plugin uses the last `Suggested next prompt:` in the latest completed reply. The prompt can start on the same line or the next nonempty line. If your agent doesn't already include this line, add the following instruction to `AGENTS.md` for [Codex](https://developers.openai.com/codex/) and Codex-based `bifrost` agents, or to `CLAUDE.md` for [Claude Code](https://code.claude.com/docs/en/overview).

> End each reply with one line in the form `Suggested next prompt: "Run the tests."` Choose a follow-up that fits the conversation. Leave out sensitive details.

Use double quotes for prompts that span lines. The preview shows up to 900 characters. **Insert** copies the full suggestion and stays available if you clear the draft. If the suggestion exceeds the composer limits or contains hidden control or format characters, the button shows why it is disabled.

## Permissions and limits

Other plugin pages with `session.read` can read the full preview through [shared UI state](https://github.com/agent-of-empires/agent-of-empires/blob/v1.29.0/docs/plugin-api.md#page-bridge) before you click **Insert**.

The plugin makes no model requests and saves no transcripts. It uses the [plugin API](https://github.com/agent-of-empires/agent-of-empires/blob/v1.29.0/docs/plugin-api.md#reading-the-last-turn) to list sessions, read the last completed response, and check and edit the draft on click. The transcript grant permits reads across structured sessions. The worker skips archived, trashed, and snoozed sessions at startup.

Use one dashboard per session. Draft edits are scoped to the session. Another open view of the same chat can also receive the edit. Wait for the draft to appear before typing or switching views. A slow or disconnected dashboard can miss the brief edit. Reloading the plugin can show the last suggestion again.

## Update or disable

- To install the latest release, run `aoe plugin update io.cogax.prompt-suggestions`.
- To turn off suggestions, run `aoe plugin disable io.cogax.prompt-suggestions`.
- To remove the plugin, run `aoe plugin uninstall io.cogax.prompt-suggestions`.
