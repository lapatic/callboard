# Callboard

**A live decision board for directing Claude agents.** You keep one page open. Your agents
post what they're doing, what they've finished, and every choice they'd otherwise make
on their own. You click to decide, and they apply your answers.

On a theatre callboard, the crew reads the director's calls. Here, your agents read yours.

![Callboard showing a status line, milestones, and open decisions with image options](docs/screenshot.png)

- **One file, no dependencies.** It's an MCP server and the web page together, and needs Node 18 or newer.
- **Live.** Updates arrive instantly over server-sent events. Nothing needs reloading and there is no login.
- **Shared.** Several agent sessions on the same project all post to the same board.

## Contents

- [The idea](#the-idea)
- [What's on the page](#whats-on-the-page)
- [Install](#install)
- [Tools the agent gets](#tools-the-agent-gets)
- [Settings](#settings)
- [How it works](#how-it-works)
- [The style](#the-style)
- [HTTP API](#http-api)
- [License](#license)

## The idea

You're the director and the agent is the crew. Agents are fast and capable, but on their
own they settle a hundred small questions of taste without you. Callboard turns each of
those into a decision you can make in one click, without slowing the agent down:

1. **Every specific choice goes on the board.** That covers style, content and behaviour. The
   agent never settles one silently. It carries on with its own default while it waits, then
   changes course when your answer arrives.
2. **Deciding is cheap.** Each decision is either multiple choice or approve/deny. The agent's
   suggestion is preselected, so one click accepts it. Options show real screenshots or renders,
   not descriptions. A note lets you say "something else" or adjust an option.
3. **You're kept in the loop without asking.** The agent updates a one-line status about once a
   minute and posts a milestone every few minutes. Decisions arrive in a steady trickle,
   not a large batch.
4. **Every loop gets closed.** Answers show as *queued* until the agent applies them and marks
   them *applied*. Messages show *sent* until the agent reads them and replies. Questions
   that stop mattering are retired with a reason, never left hanging.
5. **A note outranks its option, and the later answer wins.**
6. **The agent learns your taste.** When you pick something other than its default, it shifts
   its later defaults that way.
7. **One source of truth.** The Reference drawer holds the project's living material, such as
   facts, parts, rules and lists. The agent keeps it current.

These rules ship inside the server as MCP instructions, so any agent that connects already
knows how to work this way.

## What's on the page

| Area | What it's for |
| --- | --- |
| **Status** (top) | One line about what the agent is doing right now. Its pulsing dot shows the page is live. |
| **Message bar** | Tell the agents anything, at any time. Each message shows *sent*, then *seen ✓* with the agent's reply. |
| **Milestones** (left) | What got finished, with a picture when there is one. |
| **Decisions** (right) | Open questions, with the suggested option highlighted. Answered ones fold away with a *queued* or *applied* chip and a *change* link. |
| **☰ Reference** (top left) | A drawer of tabs the agent fills with the project's material. |

Click any image to zoom it. On a phone, the two columns become tabs.

## Install

Add Callboard to a project's `.mcp.json`:

```json
{
  "mcpServers": {
    "callboard": { "command": "npx", "args": ["-y", "github:lapatic/callboard"] }
  }
}
```

Or download `callboard.js` and point at it directly:

```json
{
  "mcpServers": {
    "callboard": { "command": "node", "args": ["/path/to/callboard.js"] }
  }
}
```

With Claude Code you can also add it from the command line:

```sh
claude mcp add callboard -- npx -y github:lapatic/callboard
```

Start a session and ask the agent to work through Callboard. Its first `hub_status` call
starts the board and prints the URL, which is http://localhost:9562 by default. Open it and leave it open.

To keep the page up when no agent is running, run it on its own:

```sh
node callboard.js --serve
```

## Tools the agent gets

| Tool | What it does |
| --- | --- |
| `hub_status` | Sets the live one-line status, starts the board if needed, and returns its URL. |
| `hub_milestone` | Posts something finished, with an optional image. |
| `hub_decision` | Asks a question: `choice` (2 to 5 options, with a default) or `approve` (yes/no). Options can carry images or audio. |
| `hub_pending` | Lists answered-but-unapplied decisions (oldest first, so later answers win) and unread messages. `show: "open"` and `show: "all"` list other decisions. |
| `hub_applied` | Marks answers as applied once they're in the work. |
| `hub_retire` | Closes a decision that no longer matters, with a reason. |
| `hub_read` | Marks a message read, with an optional reply shown under it. |
| `hub_reference` | Replaces tabs in the Reference drawer. Each item has a name, tags, text, facts and an optional image. |
| `hub_wait` | Blocks until you answer something or send a message, for when the agent is idle. |

Images and audio can be given as local file paths. Callboard copies them in and serves them.

## Settings

Settings are environment variables, and all of them are optional. Set them in the `env` block of the MCP config.

| Variable | Default | What it does |
| --- | --- | --- |
| `HUB_DIR` | `<project>/.callboard` | Where `data.json` and `images/` are kept. |
| `HUB_NAME` | the project folder's name | The name shown in the header. |
| `HUB_PORT` | `9562` | The first port to try. If another project's board already has it, Callboard moves up a port. |
| `HUB_HOST` | `127.0.0.1` | Set `0.0.0.0` to open the board from your phone on the same network. There is no login, so only do this on a network you trust. |

Add `.callboard/` to your `.gitignore` unless you want to keep the decision history in the repo.

## How it works

The first session that needs the board starts a small HTTP server inside its MCP process.
Later sessions find it through `/api/whoami` and share it. If the hosting session exits,
the next tool call from any other session takes over, and the data is safe in `data.json`.
Each project gets its own board, so two projects can run side by side on neighbouring ports.

## The style

The page is quiet, dark, warm and dense, like a control room at night.

- **Colour:** a near-black background (`#0e0f11`), warm off-white text (`#e6e3dc`), and a single amber
  accent (`#d9a441`). Green marks approved or applied, and red marks denied or offline.
- **Type:** small uppercase, letter-spaced labels and 15px semibold titles, all in the system sans.
- **Cards:** 10px corners and 1px hairlines. Open questions get a faint amber edge, and answered
  ones fade back and fold to one line.
- **Motion:** only two effects, a pulsing dot beside the status and an amber flash on anything new.

## HTTP API

The page uses this API, and scripts can use it too:

```
GET  /api/state              GET  /api/events (SSE)          GET /api/whoami
POST /api/status {text}      POST /api/milestone {title, body, image}
POST /api/decision {title, type, options, default, detail, category, image, audio}
POST /api/decision/:id/answer {answer, note}
POST /api/decision/:id/applied
POST /api/decision/:id/retire {reason}
POST /api/message {text}     POST /api/message/:id/read {reply}
POST /api/reference {tabs, replace}
```

## License

MIT
