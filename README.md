# Pomodoro for Thymer

A Pomodoro timer plugin for [Thymer](https://thymer.com), built as a Collection Plugin. It lives in your sidebar as a live countdown widget, logs every completed focus session as a record, and lets you review your history in table or board views.

## Features

- 🍅 **Sidebar timer widget** — countdown ring, task input, Start/Pause/Reset/Skip controls
- ⏱️ **Status bar countdown** — current phase + time remaining, click to start/pause
- ⌘ **Command palette actions** — `Pomodoro: Start / Pause`, `Pomodoro: Reset Timer`, `Pomodoro: Skip to Next Phase`
- 📝 **Automatic session logging** — every completed Work phase is saved as a record (Type, Duration, Started At, Task)
- 📊 **Built-in views** — an "All Sessions" table and a "By Type" board, so your history is queryable and sortable
- 🔔 **Toast notifications** when a phase ends, with automatic advance into the next phase
- 🔁 **Configurable long-break cadence** (e.g. long break every 4th work session)

## Installation

1. In Thymer, create a new **Collection**.
2. Open **Edit as Code** on the collection.
3. Paste the contents of [`plugin.json`](./plugin.json) into the **Configuration** tab.
4. Paste the contents of [`plugin.js`](./plugin.js) into the **Code** tab.
5. Save. The Pomodoro widget will appear above the collection in the sidebar.

## Configuration

Default timings live under `custom` in `plugin.json`. Edit these values (via Edit as Code, or by asking the plugin to update its own config) to change behavior:

| Key | Default | Description |
|---|---|---|
| `work_minutes` | `25` | Length of a focus session |
| `short_break_minutes` | `5` | Length of a short break |
| `long_break_minutes` | `15` | Length of a long break |
| `sessions_before_long_break` | `4` | Work sessions completed before a long break is triggered |
| `auto_start_next` | `true` | If `true`, the next phase starts automatically when the timer was running when the previous phase ended |

## Fields

Each logged session record has:

| Field | Type | Notes |
|---|---|---|
| `Type` | Choice | `Work`, `Short Break`, `Long Break` |
| `Duration` | Number | Minutes |
| `Started At` | Date/time | When the phase began |
| `Task` | Text | Optional label typed into the widget |

## Views

- **All Sessions** — table view of every logged session, sorted newest first
- **By Type** — board view grouped by `Type`

## How it works

The plugin keeps timer state in memory and ticks every second via `setInterval`. When a Work phase completes, it creates a new record in the collection (`collection.createRecord`) and sets its properties directly — so the sidebar widget's "sessions today" count is always derived from real records, not an in-memory counter. Toasts and status-bar updates fire on every phase transition.

## License

MIT — do whatever you'd like with it.
