<p align="center">
	<img src="brand/logo/favicon-agent-bg-32.svg" alt="" width="96" height="96" />
</p>

<p align="center">
	<picture>
		<source media="(prefers-color-scheme: dark)" srcset="brand/logo/wordmark-caelence-agent-dark.png" />
		<img src="brand/logo/wordmark-caelence-agent.png" alt="Caelence agent" width="480" />
	</picture>
</p>

<p align="center">
	<a href="https://m8ven.ai/mcp/useavalon/caelence-agent"><img src="https://m8ven.ai/badge/mcp/useavalon/caelence-agent" alt="M8ven Score" /></a>
</p>

A harness with a desktop app and a terminal UI for OpenRouter models, skills, and integrations.

The package is [`@useavalon/caelence-agent`](https://www.npmjs.com/package/@useavalon/caelence-agent) on npm and needs [Bun](https://bun.sh) 1.2 or later.

## Install

```bash
bunx --bun @useavalon/caelence-agent desktop
```

That starts the desktop app, and you paste an OpenRouter key in Settings. The window build needs [Rust](https://rustup.rs) on the machine.

<p align="center">
	<img src="brand/previews/desktop-chat.png" alt="Desktop chat" width="720" />
</p>

For the terminal UI:

```bash
export OPENROUTER_API_KEY=…
bunx --bun @useavalon/caelence-agent
```

`bun add -g @useavalon/caelence-agent` installs the short names `caelence` and `caelence desktop`.

## Config

You can run with no config file, in which case the defaults below apply. To change them, add `harness.config.ts` at the project root:

```ts
import type { HarnessConfig } from "@useavalon/caelence-agent";

export default {
	name: "my-agent",
	model: "openrouter/auto",
	instructionsFile: "AGENTS.md",
	skillsDir: "skills",
	evalsDir: "evals",
	theme: "caelence",
	mode: "agent",
	reasoningEffort: "low",
	tools: { exec: { approval: "prompt" } },
	mcp: [],
	// browser: { enabled: true }, // see Browser
	// decisions: { enabled: false }, // see Decisions
} satisfies HarnessConfig;
```

| File | Role |
|------|------|
| `harness.config.ts` | Name, model, reasoning effort, mode, skills, evals, theme, approvals |
| `skills/**/SKILL.md` | Skills the agent can load |
| `evals/<suite>/eval.ts` | Eval suites |
| `AGENTS.md` | Project instructions |
| `~/.harness/AGENTS.md` | User instructions for every project |
| `.harness/sessions/` | Session logs |
| `~/.harness/memory/` | User memory facts, if enabled |
| `.harness/memory/` | Project memory facts, if enabled |
| `~/.harness/integrations.json` | Connected hosted MCP servers |

The desktop stores the OpenRouter key in `~/.harness`. The terminal UI reads `OPENROUTER_API_KEY`, and optionally `OPENROUTER_MODEL`, `OPENROUTER_BASE_URL`, and `HARNESS_REASONING_EFFORT`.

## Commands

```
caelence desktop              Desktop window (needs Rust)
caelence                      Terminal UI
caelence chat -m "…"          One turn, then exit (no TUI)
caelence --mode plan          Start the TUI in plan mode
caelence eval [name]          Run an eval suite, or list suites
caelence experiment           Local website-generation regression (no Langfuse)
caelence init                 Add .harness/ to .gitignore
caelence skill find [query]   Bundled skills and popular skills.sh
caelence skill add <src>      Install into ~/.harness/skills
caelence skill remove <name>  Uninstall a user skill, or disable a project skill
caelence help                 This list
```

Flags: `--mode ask|plan|agent`, `--effort none|minimal|low|medium|high|xhigh`, `--cwd <path>`, `-m` / `--message <text>`.

`caelence chat -m` is the non-interactive path for scripts and CI: it sends one message, prints the reply and any tool lines, then exits without opening the desktop or the terminal UI. `--mode` still applies, and if stdin is not a TTY, tool approval is deny.

`caelence init` only appends `.harness/` to `.gitignore` so session logs are not committed. If you want a starter host project, `caelence init --examples` writes a sample `harness.config.ts`, `AGENTS.md`, a skill, and an eval, with `--name` setting the config name.

In the desktop and the terminal UI, `/` opens slash commands, and Tab completes them in the terminal.

<p align="center">
	<img src="brand/previews/desktop-commands.png" alt="Desktop slash commands" width="720" />
</p>

```
/help              this list
/skills            loaded skills
/skill find [q]    browse bundled and skills.sh
/skill add         install a bundled or skills.sh skill
/skill new         author a project skill
/skill remove      remove a user skill
/integrations      connect MCP servers
/eval [name]       run an eval suite
/clear             new session
/resume            pick a session by title
/model             pick a model
/mode              ask, plan, or agent
/effort            reasoning effort
/compact           summarize earlier turns
/memory            remember across chats
/image [prompt]    generate an image
/video [prompt]    generate a clip
/transcribe        speech to text model
/settings          OpenRouter API key
/exit              quit
```

`/skill add --project` installs into the project's `skillsDir` rather than the user store. `/skill new` takes a name and a short brief and authors a project skill from that.

## Skills

A skill is a `SKILL.md` file whose YAML front matter has `name` and `description`. Anything you add from the catalog is copied into `~/.harness/skills`; skills that already live in the current project load as well, and the project copy wins when the names collide.

The package also ships a catalog of bundled skills and popular listings from skills.sh, but those are not injected into the prompt until you add them. Once added they behave like any other skill. Existing `skills/`, `.cursor/skills`, and `.claude/skills` folders in the repo are picked up automatically. If you want a project skill on disk but out of the prompt, disable it from `/skill find` instead of deleting the file.

<p align="center">
	<img src="brand/previews/desktop-skills.png" alt="Desktop skills" width="720" />
</p>

| Add | What you get |
|------|------|
| `copywriting` | One writing pipeline: RMBC, Harry Dry, then copy-editor. No invented metrics or testimonials. |
| `impeccable` | Visual QA against the host `design.md` (Apache 2.0 adaptation) |

## Integrations

Hosted MCP servers show up as extra tools the agent can call. You connect them from the desktop sidebar or with `/integrations` in the terminal; the browser handles sign-in, and the tools are available on the following turn.

<p align="center">
	<img src="brand/previews/desktop-integrations.png" alt="Desktop integrations" width="720" />
</p>

| Connect | Needs |
|------|------|
| Hosted server | Browser sign-in |
| Google or Microsoft | Desktop OAuth client in Settings |
| Figma | Dev Mode MCP in Figma desktop |

Most catalog servers only need that browser sign-in. Google Workspace and Microsoft 365 need a desktop OAuth client pasted in Settings first, and Figma talks to the Dev Mode MCP server running in Figma desktop.

Each connection is stored in `~/.harness/integrations.json`, and disconnecting removes that row. Local stdio servers are configured separately through `mcp` in `harness.config.ts` (`command`, `args`, `env`).

## Modes

| Mode | Tools |
|------|------|
| `ask` | Read, search, git status / diff / log |
| `plan` | Ask plus `todo_write` |
| `agent` | Writes, `exec`, `git_commit`, and `task` |

Start in `ask`, `plan`, or `agent` with `/mode`, which changes which tools are available. `exec` and `git_commit` prompt for approval by default (`prompt`), and `auto` still refuses destructive commands. Local exec is the host machine rather than a sandbox.

## Decisions

Some choices need an answer but no text. For those the harness asks a decision model, [Jev](https://openrouter.ai/docs/guides/community/jev) from TypeSafe through OpenRouter, instead of a chat model. It returns a probability for a yes/no or pick-one question, and each call costs about a hundredth of a cent. It is on whenever an OpenRouter key is set.

| Decision | What it does |
|----------|--------------|
| Approval | Before a permission prompt for `exec`, `git_commit`, or a file write, asks whether the call matches your request and is easy to undo. At 0.9 or higher it runs without asking. Otherwise you are asked as before |
| Memory | When memory is on, asks whether a turn holds anything worth keeping. If clearly not, it skips the extraction call |
| Shortcuts | A host can answer a message with one tool call and skip the chat model. See `shortcut` in `createHarness` |

A decision can only remove a prompt or a model call. It never refuses anything, and destructive commands and upload edits always ask. If the call fails, times out after 4 seconds, or the score is unsure, the harness does what it did before.

What leaves your machine: for approvals, your message and the tool call (long values are clipped to 600 characters). For memory, the turn text, clipped to 3,000 characters. Both go to TypeSafe through OpenRouter.

```ts
decisions: {
	enabled: true,          // false turns every decision off. HARNESS_JEV=0 does the same
	approvals: true,
	memory: true,
	shortcuts: true,
	approvalThreshold: 0.9, // chance of "safe to run" needed to skip a prompt
	model: "typesafe/jev-1.14",
},
```

The model is pinned because probabilities shift between releases. If you change it, check the thresholds again.

## Browser

The agent can drive Chrome. It is off until you ask for it. Put `@browser` in a message and the browser tools are available for the rest of that chat, for example `@browser find the pricing page on example.com`. It only runs in `agent` mode.

There are two ways to run it. Set `browser` in `harness.config.ts`:

```ts
browser: { enabled: true, backend: "separate" },
```

| Setting | Effect |
|---------|--------|
| `enabled` unset | On for chats where a message contains `@browser` |
| `enabled: true` | Always available, no mention needed |
| `enabled: false` | Never available, `@browser` is ignored |
| `backend: "separate"` | The default. Its own signed-out Chrome, through browser-use |
| `backend: "chrome"` | Your own Chrome, where you are already signed in, through Playwright MCP |
| `headless: true` | Separate backend only. Run Chrome without a window |

### Separate Chrome (default)

Runs [browser-use](https://docs.browser-use.com/open-source/introduction). It needs [`uv`](https://docs.astral.sh/uv/). The first use downloads browser-use (about 100 Python packages) and can take a minute, and later starts take a few seconds. It starts when you first use it, and finds `uv` even when the app was launched from the Dock.

It uses its own Chrome profile in `~/.config/browseruse/profiles/default`, so it does not see your everyday sign-ins. Sign in once in that window and it stays. Telemetry and cloud sync are switched off. `browser_extract_content`, `browser_screenshot`, and browser-use's own sub-agent are not exposed, because they need a separate OpenAI key or return images. The tools are not gated by an approval prompt, so the agent is only told to ask before buying, sending, posting, or deleting.

### Your own Chrome

Attaches to the Chrome you have open, with your logins, through [Playwright MCP](https://playwright.dev/mcp/configuration/browser-extension). It needs Node.js. Chrome has not allowed attaching to your normal profile through a debug port since version 136, so you turn on the supported switch once: open `chrome://inspect/#remote-debugging` in Chrome, tick **Allow remote debugging for this browser instance**, and approve the permission Chrome shows. Until you do, the agent gets those steps and passes them on.

Because the agent acts as you on every site you are signed in to, this backend is stricter:

- It attaches to the browser named by `browser.app`: `chrome` (default), `edge`, `arc`, `brave`, or `chromium`. It never falls back to a different one, so it cannot end up in a browser you did not choose. If that browser is not set up, the agent is told to say so, and the next turn tries again.
- It gets 13 page tools. JavaScript execution, file upload, and network inspection are not offered.
- It works only in a tab it opens itself. Closing and switching your tabs is refused, and so is navigating before it has its own tab, because navigation replaces the tab you are looking at.
- You are asked before it opens a site you did not name, clicks a button that commits something (post, send, buy, delete, and the Danish equivalents), accepts a dialog, or clicks any button after typing. The last one does not depend on the button's wording. An approval covers one action, and "always allow" and a host's auto-approve mode do not skip it.

These checks stand in front of a model. They are not a security boundary, and a page can still try to talk the agent into something. Playwright is pinned to 0.0.83.

## Background agents

The agent can start subagents that run while it keeps working. `spawn_agent` returns an id at once, `await_agents` collects the reports, and `cancel_agent` stops one. Explore agents get only the tools that declare themselves read-only, and are the default; in ask and plan mode they are the only kind. An agent never outlives the turn that started it.

```ts
export default {
	subagents: {
		exploreModel: "z-ai/glm-5.2", // a small fast model for search; defaults to the chat model
		maxConcurrent: 4,
		maxPerTurn: 12,
		// background: false turns spawn_agent off and keeps the blocking `task` tool
	},
};
```

`HARNESS_EXPLORE_MODEL` and `HARNESS_SUBAGENT_MODEL` override the models. A host that calls `runTurn` itself builds the same tools with `createBackgroundAgents`.

## Memory

Turn it on from the Memory tab or `/memory on` if you want later chats to keep prefs and project decisions. After a turn the model adds a few of those to `~/.harness/memory` and `.harness/memory`, and the next session only sees the ones that fit what you asked. `/memory` lists them, `/memory delete 1` removes a line, and `/memory pin 1` copies it into `AGENTS.md`.

Recall matches on words by default. Set `memory.embeddings.enabled` (or `HARNESS_MEMORY_EMBEDDINGS=<model>`) to also match on meaning; fact text is then sent to the embeddings endpoint of your OpenRouter base URL, and the vectors are kept in `vectors.json` beside the facts. When memory is on the agent also gets `memory_search` and `memory_save`.

A host keeps memory in its own database by passing a `MemoryStore` to `createHarness`, or by implementing `MemoryBackend` (load, insert, remove, and optionally a vector index) and wrapping it with `createMemoryStore`.

For shared context across a team, `createLayeredMemoryStore` reads several stores as one, narrowest first (a project, then its workspace). The agent writes to the narrowest layer only; `promote` moves a fact wider, which a host does when a person asks. `synthesizeMemoryBrief` turns a scope's facts into a short brief to put in the prompt.

## Library

The desktop, the terminal UI, and `caelence chat -m` all call `createHarness`, so you can drive the same runtime from a bot, a script, or another host UI.

```bash
bun add @useavalon/caelence-agent
```

```ts
import { createHarness } from "@useavalon/caelence-agent";

const harness = await createHarness({ cwd: process.cwd() });
await harness.runTurn("fix the failing test", (event) => {
	if (event.kind === "text_delta") process.stdout.write(event.text);
	if (event.kind === "tool_call_start") process.stderr.write(`› ${event.toolName}\n`);
});
harness.close();
```

`runTurn` streams `AgentEvent`s (text, tools, usage, errors) while it writes the session under `.harness/sessions`. Optional arguments include `config`, `mode`, `reasoningEffort`, `provider`, `extraTools`, `approvalPolicy`, and `observability`: pass a fake provider in tests, add MCP tools of your own through `extraTools`, and implement `approvalAsk` when a host UI needs to prompt for `exec` and `git_commit`. Hosts that call `constructOpenRouterProvider` can pass `reasoningEffort` there too, and `provider` to choose which OpenRouter hosts serve the model (for example `{ order: ["coreweave", "together"] }`, so a turn stays on fast hosts and keeps its prompt cache). `createConstructAgent({ contextManager })` can pass a Strands context strategy per turn; `Offload` and `ContextManagerStrategy` are re-exported so a host does not need its own copy of the SDK.

Compaction keeps one rolling summary: each new summary folds in the one before it (the summarizer gets it as `previousSummary`), and the checkpoint is marked `rolling`, so a long chat sends one summary rather than a list that grows with every compaction. A summarizer opts in by setting `foldsPreviousSummary = true` on the function (the default summarizer does); one that summarizes only its span keeps the summaries before it. A compaction covers only as many messages as fit the summarizer's input, and an empty summary leaves the session as it was. `compactionSummaries(session)` returns what the model is given. A host with its own session store can do the same: pass the current summary to its summarizer and set `rolling: true` on the checkpoint.

If you only need types or tracing, `HarnessConfig` / `loadConfig` and the observability entry do not require constructing a harness at all.

| Import | Use |
|------|------|
| `HarnessConfig`, `loadConfig` | Typed `harness.config.ts` |
| `createOpenRouterChat` | OpenRouter chat without the full agent |
| `EvalSuite`, `runNamedEval` | Eval suites under `evals/` |
| `initHost` | Add `.harness/` to `.gitignore`. `examples: true` writes a host scaffold |
| `@useavalon/caelence-agent/observability` | Langfuse, gates, `runLocalExperiment` |

## Contributing

Bugs and feature ideas go through GitHub issues. Code from outside the org comes in as a fork and a pull request against `main`. The maintainer reviews before merge. See [CONTRIBUTING.md](CONTRIBUTING.md). Agents working in this repo should follow [AGENTS.md](AGENTS.md). Security reports use a [private advisory](https://github.com/useAvalon/caelence-agent/security/advisories/new), not a public issue.

## License

[MIT](LICENSE)
