# Persistent Graph Plus

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

An Obsidian plugin that **saves and restores the spatial layout** of your global graph — so nodes keep their place across restarts — plus find, rotate, pin, workspaces, autosave, and linked-depth views.

> **Fork notice.** This project is based on [Sanqui/obsidian-persistent-graph](https://github.com/Sanqui/obsidian-persistent-graph) (MIT). It is not the official community-plugin listing unless maintainership is transferred. See [Attribution](#attribution--license).

Suggested repository name: `obsidian-persistent-graph-plus`.

The screenshots below were taken in English Obsidian on the sample vault in [`demo-vault/`](demo-vault/).

## What’s new vs upstream

Compared with Sanqui’s Persistent Graph baseline, this fork adds or hardens:

| Feature | Description |
| --- | --- |
| **Find node** | Command palette + graph header button; default hotkey `Mod+Y`; blinks the matched node |
| **Rotate** | Rotate the whole layout around its centroid (buttons + angle slider) |
| **Linked-depth views** | From a graph node or a note, open a local graph of neighbors at depth 1–3. The view reuses the source graph’s filters, groups/colors, and forces. Relative positions from that graph stay optional |
| **Bookmark layouts** | Obsidian graph bookmarks also store node positions — reopen a bookmark to restore that view’s layout |
| **Multi-leaf restore** | Auto-restore works for all graph leaves, including sidebar / deferred graphs |
| **Restore reliability** | Wakes a cooled graph worker and delays unpinning so positions stick |

Upstream features retained: save/restore, optional filter/options persistence, pins, per-workspace layouts, autosave, simulation commands.

## Features at a glance

### Save & restore layout

![Global graph with saved layout and header actions](media/screenshots/graph-overview.png)

- **Save graph node positions** / **Restore graph node positions** via command palette or graph header buttons
- Optional **automatic restore** when a graph view opens
- Optional **autosave** on an interval
- Optional persistence of graph **filters, groups, display, and forces**
- **Graph bookmarks:** right-click a graph tab → Bookmark; node positions are stored per bookmark and restored when you open it again (multiple saved views at once)

### Find a node

![Find node modal with matching notes](media/screenshots/find-node-modal.png)

Search currently rendered graph nodes by filename or path. Selecting a result highlights it with a blink (it does not pan/zoom the camera).

### Rotate the layout

![Rotate controls in the graph panel](media/screenshots/rotate-controls.png)

In the graph controls panel, use **Rotate** (±15° or a 0–360° slider). Pinned nodes stay fixed after rotation.

### Pin nodes & linked views

![Graph node menu with Pin node and Custom view depths](media/screenshots/linked-view-menu.png)

- Right-click a note → **Pin node** / **Unpin node** (when a graph leaf is active)
- **Custom view** → depth 1, 2, or 3  
  Opens a local graph of the note’s neighbors, while keeping the **source graph filters** (tags, attachments, existing files), **groups/colors**, and forces. Direct neighbors are always included even if missing from the last layout save. Text fade is set to minimum for readability. Custom views do **not** overwrite your saved main-graph layout.

From a note, the file menu offers **Custom view** directly. The depth comes from the plugin settings.

![Note file menu with Custom view](media/screenshots/note-custom-view.png)

### Local view from a note

The note overlay opens at the default depth with the **normal graph layout and physics**. The depth buttons **1 / 2 / 3** change how many link hops are shown.

![Local graph using the default layout](media/screenshots/overlay-physics.png)

The button under the depth control, **Reference graph positions**, reuses the relative node positions saved in the source graph. It stays off until you turn it on.

![Local graph using positions from the reference graph](media/screenshots/overlay-relative.png)

### Settings

![Persistent Graph Plus settings](media/screenshots/settings.png)

The **Custom view (from a note)** section chooses the source graph bookmark and the default depth for views opened from a note.

![Custom view settings: source bookmark and default depth](media/screenshots/settings-custom-view.png)

## Commands & hotkeys

Obsidian prefixes command IDs with the plugin id.

| Command ID | Name | Default hotkey |
| --- | --- | --- |
| `persistent-graph-plus:save-node-positions` | Save graph node positions | — |
| `persistent-graph-plus:restore-node-positions` | Restore graph node positions | — |
| `persistent-graph-plus:find-node-in-graph` | Find node in graph | `Mod+Y` |
| `persistent-graph-plus:open-note-custom-view` | Open custom view for current note | `Mod+Shift+Y` |
| `persistent-graph-plus:run-graph-simulation` | Run graph simulation | — (opt-in) |
| `persistent-graph-plus:stop-graph-simulation` | Stop graph simulation | — (opt-in) |

Simulation commands appear only when **Enable graph simulation commands** is on (restart required).

## Settings

| Setting | Default | Notes |
| --- | --- | --- |
| Automatically restore node positions | On | Restores when a graph view opens |
| Save the filtered configuration | Off | Filters, groups, display, forces |
| Save graph layout separately for each workspace | Off | Uses Obsidian workspace name as key |
| Save layouts with graph bookmarks | On | Positions per graph bookmark |
| Show notification on save | Off | Notice after a global save |
| Enable Auto Save | Off | Interval 1–60 minutes |
| Enable graph simulation commands | Off | Requires restart |
| Source graph bookmark | None | Filters, colors, and forces reused by the note view |
| Default depth | 1 | Neighbor depth for a view opened from a note |

Saved layouts live in `.obsidian/plugins/persistent-graph-plus/data.json`. That file contains **note paths** from the vault. Do not commit it or share it if those paths are private.

## Installation

The plugin id is `persistent-graph-plus`. The older id `persistent-graph` is no longer used. Install this build as a new plugin; it does not read the previous plugin folder or its `data.json`.

### From a GitHub release (manual)

1. Download `main.js`, `manifest.json`, and `styles.css` from a [release](../../releases).
2. Copy them into:

   ```text
   <vault>/.obsidian/plugins/persistent-graph-plus/
   ```

3. Enable **Persistent Graph Plus** in **Settings → Community plugins**.

### Via BRAT (beta / fork channel)

1. Install [BRAT](https://github.com/TfTHacker/obsidian42-brat).
2. Add this repository URL once it is published on GitHub.
3. Enable the plugin.

### Build from source

```bash
cd obsidian-persistent-graph-plus
npm ci
npm run build
```

Copy `main.js`, `manifest.json`, and `styles.css` into `<vault>/.obsidian/plugins/persistent-graph-plus/`.

Development watch mode:

```bash
npm run dev
```

## Caveats

- Uses **internal Obsidian graph APIs**. Updates to Obsidian may break save/restore, pins, or rotation.
- Graph layout features are aimed at the **desktop** global graph. The plugin is marked desktop-only.
- This fork uses a new plugin id. Publish it via **manual install or BRAT**, not as a silent replacement of the official community entry, unless maintainership is transferred. See [docs/PUBLISHING.md](docs/PUBLISHING.md).

## Documentation

- [Feature guide](docs/FEATURES.md) — detailed behavior
- [Publishing checklist](docs/PUBLISHING.md) — pre-release steps
- [Security policy](SECURITY.md) — reporting and `data.json`

## Attribution & license

Persistent Graph Plus is a derivative of **Persistent Graph** by [Sanqui](https://github.com/Sanqui/obsidian-persistent-graph), licensed under the MIT License.

Copyright (c) 2022 Sanqui \<me@sanqui.net\>  
Copyright (c) 2026 axel.prouvost

See [LICENSE](LICENSE) for the full text.
