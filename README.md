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

1. **Pick your folders.** The first launch creates `config.json` in the app folder. List the folders that hold your projects, then restart the app:

   ```json
   {
     "groups": [
       { "title": "Projects", "path": "~/code" },
       { "title": "Work", "path": "~/work" }
     ]
   }
   ```

   Each folder inside a group shows up as a project.

2. **Meet the Hub.** The app creates a hub folder (`_hub` inside your first group) with instructions for the Hub. Open the Hub tab and say **"set up my projects"**. It writes a brief for each project and tells each project's sessions to use it.

3. **Get notifications** (Claude Code). Add this to `~/.claude/settings.json`, with your own path to the app folder:

   ```json
   {
     "hooks": {
       "Notification": [{ "hooks": [{ "type": "command", "command": "/path/to/pwr-ade/hub-notify.sh notification", "async": true }] }],
       "Stop": [{ "hooks": [{ "type": "command", "command": "/path/to/pwr-ade/hub-notify.sh stop", "async": true }] }]
     }
   }
   ```

   This needs `jq` (`brew install jq`).

## Tips

- Hover a project for a **new session** or a **terminal** there.
- **⌘K** searches projects.
- The pill at the bottom of the sidebar switches between Claude, Crush and Antigravity.
- A brief line like `**Deadline:** 2027-01-15 demo` adds a countdown and shows in the calendar. `**Run:** npm run dev` adds a run button.
- The Hub's instructions are in `_hub/AGENTS.md`. Edit them to change how it works.

## If something's wrong

- **Blank terminals or a `node-pty` error:** run `npm run rebuild`, and again after every `npm install`.
- **`command not found` in a tab:** that CLI isn't installed. Switch with the pill at the bottom of the sidebar.
- **No notifications:** check the path in your hooks and that `jq` is installed.

## More settings

Other `config.json` keys: `harness` (`"claude"`, `"crush"` or `"antigravity"`), `hub` (a different hub folder), and `focus` (project names to pin in ⌘K). Run `node test-hubs.js` and `node test-scaffold.js` to check the config and setup logic.
