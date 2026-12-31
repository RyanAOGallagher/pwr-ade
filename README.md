# PWR-ADE

A desktop app for running AI coding agents (Claude Code, Crush or Antigravity) across all your projects.

## How it works

- **One tab per project.** Click a project in the sidebar to open an agent session in that folder.
- **A Hub that keeps track.** The first tab is the Hub, a session that acts as your project manager. It keeps a short **brief** for each project and a **daily log**, as plain markdown files.
- **Sessions start briefed.** Each project session reads its brief when it starts and writes back what it did. So every session knows where things stand, and the Hub can answer "what's going on across my projects?"

Also there: plain terminals, a code editor for project files, a browser for your dev servers, split panes, and notifications when a session needs you.

## Install

You need macOS, [Node.js](https://nodejs.org) 18+, and at least one agent CLI ([Claude Code](https://claude.com/claude-code), [Crush](https://github.com/charmbracelet/crush) or Antigravity).

```sh
xcode-select --install   # if you haven't already
git clone https://github.com/RyanAOGallagher/pwr-ade.git
cd pwr-ade
npm install
npm run rebuild
npm start
```

Optional: `./make-app.sh` creates `builds/PWR-ADE.app` to put in your Dock.

## Set up

The first launch shows a setup screen:

1. **Pick your project folders** and give each a name. Every folder inside them shows up as a project.
2. **Pick your agent CLI** (you can switch later).
3. **Notifications** (Claude Code): leave the box ticked to get notified when a session needs you. It adds two hooks to `~/.claude/settings.json` and keeps a backup. Needs `jq` (`brew install jq`).

Then open the **Hub** tab and say **"set up my projects"**. It writes a brief for each project and tells each project's sessions to use it.

## Tips

- A project's **Chats** can be sorted into groups. Click the circle next to a chat or a group when you're finished with it: it moves out of the way, and a new message brings it back. Drag groups and chats to put them in your own order, or drop a chat on another group to move it there.
- Hover a project for a **new session** or a **terminal** there.
- **⌘K** searches projects.
- **⌘B** hides or shows the sidebar.
- The pill at the bottom of the sidebar switches between Claude, Crush and Antigravity.
- The gear next to it has the theme and the language (English or 한국어).
- A brief line like `**Deadline:** 2027-01-15 demo` adds a countdown and shows in the calendar. `**Run:** npm run dev` adds a run button.
- The Hub's instructions are in `_hub/AGENTS.md`. Edit them to change how it works.

## If something's wrong

- **Blank terminals or a `node-pty` error:** run `npm run rebuild`, and again after every `npm install`.
- **`command not found` in a tab:** that CLI isn't installed. Switch with the pill at the bottom of the sidebar.
- **No notifications:** check that `jq` is installed and that `~/.claude/settings.json` has the two `hub-notify.sh` hooks.
- **Redo the setup:** delete `config.json` in the app folder and restart.

## More settings

Other `config.json` keys: `harness` (`"claude"`, `"crush"` or `"antigravity"`), `hub` (a different hub folder), `focus` (project names to pin in ⌘K), and `pinned` (folders kept at the top of the sidebar, e.g. `["~/notes"]`). Chat groups and done marks are kept in `chats.json`. Run `node test-hubs.js`, `node test-scaffold.js` and `node test-chats.js` to check the config, setup and chat logic.
