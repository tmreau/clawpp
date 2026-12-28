<div align="center">

<img src="assets/icon.png" alt="clawpp logo — a lobster claw holding a cigarette" width="160">

# clawpp

**claw · pen · plan** — a pixel-art *open-plan office* for your OpenClaw agents.

Every agent gets a desk cluster, every session a little worker. Watch them type, wait, get stuck,
take the lift, and wander off to the break room — live, right inside the Control UI.

*Yes, it also sounds like* clope *— French for the smoke break. The break room is on the ground floor.*

![OpenClaw](https://img.shields.io/badge/OpenClaw-%E2%89%A5%202026.11.10-e3b341)
![Type](https://img.shields.io/badge/plugin-feature%20%2B%20Control%20UI-3d7bfd)
![Agent tools](https://img.shields.io/badge/agent%20tools-none-22c55e)
![Version](https://img.shields.io/badge/version-0.4.4-9b51e0)

[What's new — CHANGELOG](CHANGELOG.md)

</div>

---

<p align="center">
  <img src="docs/hotel-family-floor.png" alt="Make.org floor: in Make Dev's dev pod one session waits for its sub-agents (hourglass) while they work, a Make Product agent raises its hand inside an orange halo, a Make Ops session is blocked" width="860">
</p>

## Contents

- [What you get](#what-you-get)
- [The building](#the-building)
- [The list view](#the-list-view)
- [Install](#install)
- [Configuration](#configuration)
- [How sessions are placed](#how-sessions-are-placed)
- [Development](#development)
- [Under the hood](#under-the-hood)
- [Changelog](CHANGELOG.md)

## What you get

A native page in the Control UI sidebar, named after your default agent — **“Whisky Corp”** if your
main agent is Whisky — with a building icon that turns solid when selected.

| | |
|---|---|
| 🏢 **Hotel view** | An isometric, Habbo-style building, one floor at a time, full height on the right. Characters walk with pathfinding, ride the **lift** between floors, enter and leave through the ground-floor door. |
| 📋 **List view** | Every pole (desk cluster) grouped by floor, top floor first and the **ground floor at the bottom**, like a real building. Each desk card shows the session's state and, while it works, its **current step** right inside the card, under the state (2 lines max, full text on hover). Click a desk to open the session details right under its pole. |
| 🧭 **Agent families** | Group agents by id prefix (`make-…`) into their own floor, each with its own dev pod. Floors are generated from config. |
| 🔗 **Invocation links** | Animated arrows between a session and the sessions it spawned, across agents. Their colour tells the kind (between agents or within a pole); the label (*whisky → dev*, *sous-agent*…) shows only **when you hover an arrow**, so labels never cover the cards. The **Liens : Aucun** filter hides the arrows. |
| ⚡ **Live** | Follows the Gateway's session events, with a 12 s safety refresh. No polling of agents' transcripts. |

> The interface itself is in French (*au travail*, *en pause*, *Pôle libre*…).

## The building

<table>
<tr>
<td width="50%" valign="top">

<img src="docs/hotel-ground-floor.png" alt="Ground floor: in the glass-walled office the director waits for its sub-agents (hourglass); paused sessions from other floors relax by the ping-pong table and in the Club lounge">

**Ground floor — Direction & Détente**
The director's glass office (your default agent, a single pole), the entrance, the lift, a bar,
a Club lounge, ping-pong and foosball. Paused sessions from **every** floor come down here to relax.

</td>
<td width="50%" valign="top">

<img src="docs/hotel-open-plan.png" alt="Open plan floor: in the dark dev pod a sub-agent raises its hand inside an orange halo while its parent waits for its sub-agents (hourglass); a Research agent raises its hand in a halo on the light floor; a queued Writer session, en attente (question mark)">

**+1 — Open plan**
Agents without a family. A central aisle runs from the lift, with **three islands on each side**.
The first island is the **dev pod** (black desks, dual screens, server rack, rubber duck), held by
the agent named `dev`.

</td>
</tr>
</table>

**+2, +3… — one floor per family**, in config order, each with its own dev pod held by
`<prefix>dev` (e.g. `make-dev`). A group with more agents than poles spills over to the next floor.

## The list view

<p align="center">
  <img src="docs/list-view.png" alt="List view, floors +2 and +1: desk cards with the current step inside the card, sessions marked délégué · 2 (waiting for 2 sub-agents), three agents raising their hand (t'attend), en attente and bloquée sessions, and unlabelled invocation arrows" width="700">
</p>

The same poles as the hotel, as cards. Each card shows the session's state in a short form that fits
on one line — *t'attend* for a raised hand, *délégué · 2* for a session waiting for 2 sub-agents; the
legend, the card's tooltip, the details and the hotel keep the full wording (*attend ta réponse*,
*délégué · 2 sous-agents*). While a session works, its **current step** sits inside the card, under
the state, on 2 lines at most (the full text is in the card's tooltip and in the details). Long titles
are truncated cleanly instead of spilling over the pole's name or the neighbouring cards.

**Invocation arrows** link a session to the sessions it spawned. Their colour tells the kind (accent
between agents, green within a pole); an arrow is thicker and its label (*whisky → dev*, *sous-agent*,
*whisky invoque dev* for a new one…) appears only **while you hover it** — the hover area is a little
wider than the line, and clicking the line still selects the card under it. On a touch screen, tap an
arrow to show its label for a few seconds. **Liens** filters which arrows are drawn (*En cours*,
*Récents*, *Tous*, *Aucun*).

**Character states.** *Attend ta réponse* (raises its hand) · *au travail* (working) · *délégué*
(waiting for its sub-agents) · *en attente* (turn queued) · *bloquée* (blocked) ·
*en pause* (paused). All but paused sessions sit at their pole's desks, with a speech bubble or a raised
hand and a lit screen. Paused ones head to the break room. Automations show up as little robots.

**Waiting for sub-agents** (*délégué*, ⏳). A session whose turn has ended but that still waits for
the sub-agents it spawned (`sessions_spawn` then `sessions_yield`, `agents_wait` or a completion event)
stays at its desk with an hourglass, instead of going to the break room. Its details list the
sub-agents it waits for. It works recursively: a sub-agent waiting for its own sub-agents waits at
its desk too, and so does its parent. As soon as no descendant is running any more (success, error,
cancellation, timeout), the session goes back to its normal state: working if a new turn starts,
otherwise the break room. How it is detected, strongest signal first:

1. the Gateway's `hasActiveSubagentRun` on the session row (computed over all descendants, never expires);
2. a visible child (`spawnedBy` / `childSessions`) whose run is really live, or that is waiting itself;
3. `yieldWaitReasons: ["children"]` or `subagentRunState: "paused"` — trusted only if the session was
   active in the last 6 hours, and `yieldWaitReasons` is ignored when the Gateway says no descendant is active.

A running, queued (*en attente*) or failed turn always wins over waiting.

**Raising a hand** (*attend ta réponse*, ✋). A session with a pending `ask_user` question or a pending
exec / plugin approval stays at its desk and **raises its hand**, ahead of every other state (during an
`ask_user` the turn is still running). In the hotel view the character really lifts its right arm above
its head and waves, inside a soft, slowly pulsing **orange halo** that you can spot from the whole-floor
view (steady when the system asks for reduced motion); in the list view the desk's avatar raises its
hand, with an orange outline, and the card reads *t'attend*. The
tooltip and the session details say what it asks: the beginning of the question, or the kind of approval
(the program name for exec, the request title for plugins; never the full command). **Répondre dans la
session** in the details opens the session, where you answer as usual. A sub-agent raising its hand
keeps its parent *délégué* (⏳). The hand goes down as soon as the request is answered, cancelled or
expired.

Detection only uses the Gateway's structured pending requests, read with your own permissions, read only:
`question.list` + `question.requested` / `question.resolved` (needs `operator.questions`), and
`exec.approval.list` / `plugin.approval.list` + their `requested` / `resolved` events (needs
`operator.approvals`). Lists and events are reconciled by id (a request answered during a list call is
not resurrected), lists are re-read every 30 s and on reconnection, and requests disappear at their
expiry. Two optional hints, **off by default**: the Gateway observer's `waiting-on-user` assessment
(model-generated) and a text heuristic (the agent's last message ends with `?`).

clawpp does not send notifications. For phone, browser or chat alerts, use OpenClaw's own **Settings →
Notifications** (Web Push, and *Chat apps* for Telegram, Slack, Discord…).

## Install

```sh
openclaw plugins install git:github.com/tmreau/clawpp
```

The first install asks you to confirm the source (it is not on ClawHub) and to accept the plugin's
capabilities: one read-only server operation, and no agent tools. The page appears in the sidebar
without restarting the Gateway.

**Update** after a push:

```sh
openclaw plugins install --force git:github.com/tmreau/clawpp
```

What changed in each version: [CHANGELOG.md](CHANGELOG.md). You can pin a version with
`git:github.com/tmreau/clawpp@<tag-or-commit>`. `dist/` is committed, so
installing from git does not run a build.

> Plugin pages only load over HTTPS or on `localhost` / `127.0.0.1`.

## Configuration

Everything lives under `plugins.entries.clawpp.config`. Changes apply **without reinstalling**: the
page re-reads the config every minute, or immediately on reload. Invalid values are rejected by the
Gateway.

```json5
{
  title: "Whisky Corp",          // page title and sidebar label — default: "<default agent name> Corp"
  polesPerFloor: 6,              // poles per floor, dev pod included (1–6); the director always has one
  openPlanLabel: "Open plan",    // name of floor +1
  families: [
    {
      id: "makeorg",             // stable id
      label: "Make.org",         // floor name
      prefix: "make-",           // agents whose id starts with this prefix
      emoji: "🏢",               // optional, shown before the floor name
      paths: ["/Workspace/makeorg"], // dev work done in these folders goes to this family's dev pod
      polesPerFloor: 6,          // optional, overrides the global value
    },
  ],
  attention: {
    observerHint: false,         // also trust the Gateway observer's "waiting-on-user" (model-generated)
    questionHint: false,         // heuristic: the agent's last message ends with "?" (false positives)
  },
}
```

```sh
openclaw config set plugins.entries.clawpp.config \
  '{"families":[{"id":"makeorg","label":"Make.org","prefix":"make-","paths":["/Workspace/makeorg"]}]}' \
  --strict-json
```

| Key | Default | Notes |
|---|---|---|
| `title` | `"<agent> Corp"` | Page title **and** sidebar label. Follows renames of the default agent. |
| `polesPerFloor` | `6` | `1`–`6`. The floor plan has 3 islands on each side of the aisle. |
| `openPlanLabel` | `"Open plan"` | Floor +1. |
| `families[]` | `[]` | Up to 12. The longest matching prefix wins. |
| `attention.observerHint` | `false` | Also raise the hand on the Gateway observer's `waiting-on-user` assessment. |
| `attention.questionHint` | `false` | Also raise the hand when the agent's last message ends with `?`. Loads last messages. |

## How sessions are placed

**Floors and poles**

1. **Director.** The Gateway's default agent sits in the glass office on the ground floor.
2. **Families.** An agent whose id starts with a family `prefix` goes to that family's floor.
   Every other agent goes to the open plan (+1).
3. **Dev pod.** The pod on each floor is held by `dev` (open plan) or `<prefix>dev` (family). With
   no such agent, a generic “Pôle dev” takes its place.

**Development sessions** go to a dev pod instead of their agent's pole:

- **Which pod?** The pod of the agent's own family. For the director and family-less agents, it
  goes by folder: the family whose `paths` match the session's working directory, otherwise the
  open plan's pod.
- **What counts as dev work?** Any one of these signs:
  - a worktree or repository is attached;
  - it works in a code folder (`/src/`, `/repos/`, `/worktrees/`, `~/Workspace/`…);
  - it belongs to a session group named “dev”;
  - a `make-*` dev skill, or a precise term (*feature, implémentation, refacto, MR/PR, hotfix,
    bugfix, worktree*), appears in its title;
  - it was spawned by a dev session.
- **Exceptions.** Automations and agents' main sessions never count as dev work.

## Development

```sh
npm install
npm run lint       # typecheck src/ + test/
npm test           # node --test (unit + integration tests in test/, run as TypeScript by Node ≥ 23)
npm run build      # tsc + server bundle + `openclaw plugins build` + config schema check — commit dist/
npm run validate
openclaw plugins install --force .
```

After a browser-side change, run `npm run build`, then go to **Plugins → Advanced → Customize UI →
Reload plugin UI**.

```
src/
  index.ts          server side: the read-only `layout` operation + config schema
  config-schema.ts  config JSON schema and normalisation (shared)
  layout.ts         pure layout engine: floors, poles, colours, session → pole
  session-state.ts  pure session states: work / queued (« en attente ») / blocked / delegated (« délégué ») / paused
  user-wait.ts      pure: pending questions/approvals store (race-safe, expiry), safe summaries, optional hints
  pending-watch.ts  browser: Gateway lists + events → « attend ta réponse » (raised hands)
  link-label.ts     pure: invocation-arrow label, shown on hover
  control-ui.ts     page: list view, details, sidebar entry, selected icon
  hotel.ts          isometric hotel view: floors, lift, pathfinding, furniture
scripts/logo.py     pixel-art logo generator → assets/logo.svg
scripts/demo/       demo page: the real page with a fake host and fake sessions (?set=readme for README shots)
assets/             logo (icon.png, logo.svg) + sidebar icons (outline + selected)
test/               unit tests (node:test)
docs/               README images
```

## Under the hood

- **Server side.** A single query, `layout`, returns the normalised config. It needs
  `operator.read`, exposes no agent tool, and writes nothing.
- **Browser side.** The page reads agents and sessions through the Control UI host
  (`host.agents`, `host.sessions.observe`). It can open a session beside the page
  (`host.dock.openSession`) or navigate to it.
- **Pending requests.** The browser side also reads `question.list`, `exec.approval.list` and
  `plugin.approval.list` (and their events) with the signed-in operator's own scopes, read only:
  clawpp never answers, approves or resolves anything.
- **Icons.** The logo (`assets/icon.png`, generated by `scripts/logo.py`) is the plugin's identity
  icon in OpenClaw's plugin list, settings and install cards. The sidebar keeps a building, because
  sidebar icons are drawn as single-colour masks:

  <img src="docs/icons.png" alt="Sidebar icon — outline and selected" width="96">

  `assets/navigation-icon.svg` is declared as `controlUi.navigationIcon`.
  The solid “selected” variant is applied with a small injected style rule on the active entry.
  If a future host changes its markup, the outline icon stays.

---

<div align="center"><sub>Made with 🦞 pincers by <a href="https://github.com/tmreau">@tmreau</a></sub></div>
