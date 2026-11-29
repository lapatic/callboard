# Callboard

**A live decision board for directing Claude agents.** You keep one page open. Your agents
post what they're doing and what they've produced. They also post every choice they'd
otherwise make on their own, and anything they need from you. You click to decide or
submit what they asked for, and they apply it.

On a theatre callboard, the crew reads the director's calls. Here, your agents read yours.

![Callboard on a computer: the status line, Local-wifi access switched on with the network address, a progress feed, a "needs you" request and open decisions](docs/screenshot.png)

- **One file, no dependencies.** It's an MCP server and the web page together, and needs Node 18 or newer.
- **Runs on macOS, Linux, ChromeOS and Windows.** It works on a phone as well as on a computer.
- **Claude sets it up.** The board runs on a port that stays the same for each project. Claude prints the address for you.
- **Local-wifi access** is one switch. Turn it on to open the board from your phone.
- **Live.** Updates arrive instantly. Nothing needs reloading and there is no login.

## Contents

- [Add it to Claude](#add-it-to-claude)
- [The idea](#the-idea)
- [What's on the page](#whats-on-the-page)
- [Local-wifi access](#local-wifi-access)
- [Tools the agent gets](#tools-the-agent-gets)
- [Platforms](#platforms)
- [Settings](#settings)
- [How it works](#how-it-works)
- [The style](#the-style)
- [HTTP API](#http-api)
- [Testing](#testing)
- [License](#license)

## Add it to Claude

You need [Node.js](https://nodejs.org) 18 or newer, and Git.

**The easy way: tell Claude Code.** Open Claude Code in your project and paste this:

> Add the Callboard MCP server to this project from github:lapatic/callboard (https://github.com/lapatic/callboard). Read its README, then run the right `claude mcp add` command for my operating system with project scope. After that, use Callboard for this project: start the board, print its access details for me, and follow the working rules it gives you.

After that, restart Claude Code or run `/mcp` so the new server loads.

**Or run the command yourself.**

macOS, Linux and ChromeOS:

```sh
claude mcp add --scope project callboard -- npx -y github:lapatic/callboard
```

Windows:

```sh
claude mcp add --scope project callboard -- cmd /c npx -y github:lapatic/callboard
```

**Or edit `.mcp.json` by hand.** Put this at the project root:

```json
{
  "mcpServers": {
    "callboard": { "command": "npx", "args": ["-y", "github:lapatic/callboard"] }
  }
}
```

On Windows, use `"command": "cmd", "args": ["/c", "npx", "-y", "github:lapatic/callboard"]`.
With a downloaded copy, use `"command": "node", "args": ["/path/to/callboard.js"]` on any system.

**What happens next.** Claude starts the board on the project's fixed port and prints the access details:

```
CALLBOARD ACCESS
  This computer:  http://localhost:9562
  Local wifi:     off (switch on "Local-wifi access" on the board, or ask me)
  Port:           9562 (fixed for this project, saved in .callboard/config.json)
  Data:           /path/to/project/.callboard
```

Open the address and leave it open. To keep the board up when no agent is running, run
`node callboard.js --serve` (or `npx -y github:lapatic/callboard --serve`). It prints the same details.

## The idea

You're the director and the agent is the crew. Agents are fast and capable, but on their
own they settle a hundred small questions of taste without you. They also get stuck on
things only you can provide. Callboard turns both into one-click moments that don't slow
the agent down:

1. **Claude sets it up.** The agent starts the board itself, on a port that stays the same
   for the project every time. It then prints the access details for you straight away: the
   address, plus the network address when Local-wifi access is on.
2. **Every specific choice goes on the board.** That covers style, content and behaviour. The
   agent never settles one silently. It carries on with its own default while it waits, then
   changes course when your answer arrives.
3. **Deciding is cheap.** Each decision is either multiple choice or approve/deny. The agent's
   suggestion is preselected, so one click accepts it. Options show real screenshots or renders,
   not descriptions. A note lets you say "something else" or adjust an option.
4. **Progress goes up as it happens, with three tags, all of them used:**
   - **UPDATE**, every 5 minutes while the agent works: where things stand and what's next.
   - **TASK COMPLETED**, every time a feature is built or anything is done. It's posted straight
     away with the result attached when it can be shown. Small things count.
   - **MILESTONE**, whenever a big enough piece of work is finished.

   The feed reads like a live log, not a weekly report. A one-line status also changes about once a minute.
5. **The agent asks for what it needs.** When it's blocked on something only you can give, such
   as a fact, a file, access, or something to do in the real world, it posts a **needs you**
   request. You type the answer, upload the file, or press Done, right on the board. The agent
   works on other things until you do.
6. **Every loop gets closed.** Answers show as *queued* until the agent applies them and marks
   them *applied*. Messages show *sent* until the agent reads them and replies. Questions
   that stop mattering are retired with a reason, never left hanging.
7. **A note outranks its option, and the later answer wins.**
8. **The agent learns your taste.** When you pick something other than its default, it shifts
   its later defaults that way.
9. **The Reference drawer is the one source of truth.** It always starts with a **Readme** tab
   covering what the project is, how to use it, how it works, how it's built, and the work
   done so far. The agent keeps it short, tidy and current, rewriting sections instead of
   piling on, so anyone can open it cold and understand the project.

![The Reference drawer open on its Readme tab](docs/reference.png)

These rules ship inside the server as MCP instructions, so any agent that connects already
knows how to work this way.

## What's on the page

| Area | What it's for |
| --- | --- |
| **Status** (top) | One line about what the agent is doing right now. Its pulsing dot shows the page is live. |
| **Local-wifi access** (top right) | A switch that opens the board to other devices on your network and shows the address to type in. |
| **Message bar** | Tell the agents anything, at any time. Each message shows *sent*, then *seen ✓* with the agent's reply. |
| **Progress** (left) | The feed of UPDATE, TASK COMPLETED and MILESTONE posts, with pictures. |
| **Needs you** (top right) | Requests only you can fill: type an answer, upload a file (choose it or drag it in), or confirm with Done. |
| **Decisions** (right) | Open questions, with the suggested option highlighted. Answered ones fold away with a *queued* or *applied* chip and a *change* link. |
| **☰ Reference** (top left) | The Readme tab first, then any other tabs the agent keeps. Link straight to it with `#reference`. |

Click any image to zoom it.

## Local-wifi access

<img src="docs/phone.png" alt="Callboard on a phone, with Local-wifi access on" width="300" align="right">

Flip **Local-wifi access** in the header. The board starts listening on your network, and a
green bar shows the address and port, such as `http://192.168.1.20:9562`, with a Copy button.
Type that address on your phone, tablet or another computer on the same Wi-Fi.

- **Only the computer running the board can flip it.** On other devices the switch shows the
  state but is locked.
- **It's remembered.** The setting is saved in `.callboard/config.json`, so it survives restarts.
- **Claude can flip it too.** Ask Claude to turn local-wifi access on or off. It calls `hub_access`
  and prints the new address.
- **It's built for phones.** The columns become tabs, buttons are finger-sized, and text boxes
  don't zoom the page when you tap them.
- **There is no login.** Anyone on the network can open the board, so only use it on a network you trust.
- **Firewalls:** the first time you turn it on, Windows and macOS may ask whether Node can accept
  incoming connections. Allow it on private networks.

<br clear="right">

## Tools the agent gets

| Tool | What it does |
| --- | --- |
| `hub_status` | Sets the live one-line status. The first call starts the board and returns the access details to print. |
| `hub_access` | Returns the access details again: address, network addresses, port and data folder. Takes `wifi: true/false` to switch Local-wifi access when you ask. |
| `hub_milestone` | Posts to the progress feed with `kind` set to `update`, `task` or `milestone`, plus an optional image. |
| `hub_decision` | Asks a question: `choice` (2 to 5 options, with a default) or `approve` (yes/no). Options can carry images or audio. |
| `hub_request` | Asks you for something: `text` (an answer), `file` (an upload; the agent gets its local path) or `done` (an action you confirm). |
| `hub_pending` | Lists what's waiting for the agent: answers not yet applied (oldest first, so later answers win), submitted requests, and unread messages. |
| `hub_applied` | Marks answers or requests as applied once they're in the work. |
| `hub_retire` | Closes a question that no longer matters, with a reason. |
| `hub_read` | Marks a message read, with an optional reply shown under it. |
| `hub_reference` | Updates the Reference drawer: the Readme tab plus any others. Each item has a name, tags, text, facts and an optional image. |
| `hub_wait` | Blocks until you answer, submit or send something, for when the agent is idle. |

Images and audio can be given as local file paths or `file://` URLs. Callboard copies them in and serves them.

## Platforms

| System | Notes |
| --- | --- |
| **macOS** | Works as is. |
| **Linux** | Works as is. |
| **ChromeOS** | Use it inside the Linux development environment (Crostini), with Node and Git installed there. Open http://localhost:9562 in Chrome. For other devices, also add the port under **Settings › Linux › Port forwarding**. |
| **Windows** | Works with native Node. Launch it through `cmd /c npx …` as shown above, because `npx` is a `.cmd` script on Windows. It also works inside WSL. |

It is tested on macOS, on Linux under Node 18 and 22, and on Windows under Node 24.

## Settings

Settings are environment variables, and all of them are optional. Set them in the `env` block of the MCP config.

| Variable | Default | What it does |
| --- | --- | --- |
| `HUB_DIR` | `<project>/.callboard` | Where `config.json`, `data.json`, `images/` and `uploads/` are kept. |
| `HUB_NAME` | the project folder's name | The name shown in the header. |
| `HUB_PORT` | saved per project | Pins the port. Otherwise the first run takes 9562, or the next free port if another project already uses it, and saves it. Every later run reuses that port. |
| `HUB_HOST` | `127.0.0.1` | The starting value for Local-wifi access. `0.0.0.0` starts with it on. The switch on the board overrides this and is remembered. |

Add `.callboard/` to your `.gitignore` unless you want to keep the board's history in the repo.

## How it works

The first session that needs the board starts a small HTTP server inside its MCP process,
on the project's saved port. Later sessions find it through `/api/whoami` and share it. If
the hosting session exits, the next tool call from any other session takes over, and the
data is safe in `data.json`.

Local-wifi access re-listens on the same port, switching between this computer only
(`127.0.0.1`) and all networks (`0.0.0.0`). The page reconnects by itself. Live updates
travel over server-sent events. Files you upload to a request are saved in
`.callboard/uploads/`, and the agent is given their full local path.

## The style

The page is quiet, dark, warm and dense, like a control room at night.

- **Colour:** a near-black background (`#0e0f11`), warm off-white text (`#e6e3dc`), and a single amber
  accent (`#d9a441`). Green marks approved, applied, completed or wifi-on. Red marks denied or offline.
- **Type:** small uppercase, letter-spaced labels and 15px semibold titles, all in the system sans.
- **Cards:** 10px corners and 1px hairlines. Open questions get a faint amber edge, and "needs you"
  requests and MILESTONEs a solid one. Answered cards fade back and fold to one line.
- **Motion:** only two effects, a pulsing dot beside the status and an amber flash on anything new.

## HTTP API

The page uses this API, and scripts can use it too:

```
GET  /api/state              GET  /api/events (SSE)          GET /api/whoami
POST /api/status {text}      POST /api/milestone {kind: update|task|milestone, title, body, image}
POST /api/decision {title, type: choice|approve|request, options, default, input, detail, category, image, audio}
POST /api/decision/:id/answer {answer, note}                  (choice / approve)
POST /api/decision/:id/submit {text, file: {name, type, data}} (request; data is base64)
POST /api/decision/:id/applied
POST /api/decision/:id/retire {reason}
POST /api/message {text}     POST /api/message/:id/read {reply}
POST /api/reference {tabs, replace}
POST /api/wifi {on}                                           (only from this computer)
```

## Testing

```sh
npm test
```

This starts Callboard in a temporary folder and runs every tool, including a second
session taking over the board.

## License

MIT
