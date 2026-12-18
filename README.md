# Prompt suggestions

In a structured [Agent of Empires](https://github.com/agent-of-empires/agent-of-empires) chat, hover over the preview to read the whole suggestion. Click **Insert** with an empty message box. Edit the draft and send it yourself.

The plugin uses a single line at the end of a completed reply from [Codex](https://developers.openai.com/codex/), [Claude Code](https://code.claude.com/docs/en/overview), or the custom agent named `bifrost`. Give each agent this instruction.

> End each reply with one line in the form `Suggested next prompt: "Run the tests."` Choose a follow-up that fits the conversation. Leave out sensitive details.

The suggestion must fit on one line and contain at most 1,000 UTF-16 code units. The plugin skips suggestions with control or format characters such as zero-width joiners.

Other plugin pages with `session.read` can read the full preview through [shared UI state](https://github.com/agent-of-empires/agent-of-empires/blob/v1.29.0/docs/plugin-api.md#page-bridge) before you click **Insert**.

The plugin makes no model requests and saves no transcripts. It uses the [plugin API](https://github.com/agent-of-empires/agent-of-empires/blob/v1.29.0/docs/plugin-api.md#reading-the-last-turn) to list sessions, read the last completed response, and check and edit the draft on click. The transcript grant permits reads across structured sessions. The worker filters by agent and skips archived, trashed, and snoozed sessions at startup.

Use one dashboard per session. Draft edits are scoped to the session. Another open view of the same chat can also receive the edit. Wait for the draft to appear before typing or switching views. A slow or disconnected dashboard can miss the brief edit. Reloading the plugin can show the last suggestion again.

## Local setup

With [Node.js](https://nodejs.org/) and [AoE 1.29](https://github.com/agent-of-empires/agent-of-empires/releases/tag/v1.29.0) installed, run these commands in this folder.

```sh
node --test
aoe plugin install "$PWD"
```

Run `aoe plugin update io.cogax.prompt-suggestions` after editing the source. To turn it off, run `aoe plugin disable io.cogax.prompt-suggestions`.
