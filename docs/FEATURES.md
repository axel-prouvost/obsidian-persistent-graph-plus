# Feature guide

Persistent Graph Plus keeps the spatial layout of the Obsidian global graph and adds tools around that layout. It is a desktop plugin and depends on internal graph APIs.

## Save and restore

- **Save graph node positions** writes the current node coordinates.
- **Restore graph node positions** puts those coordinates back and pins nodes long enough for the layout to stick.
- **Automatically restore node positions** runs restore when a graph view opens, including extra graph leaves.
- **Enable Auto Save** writes the layout on an interval from 1 to 60 minutes.
- **Show notification on save** displays a notice after a manual global save.

If **Save the filtered configuration** is on, filters, color groups, display options, and forces are stored with the layout and reapplied on restore.

If **Save graph layout separately for each workspace** is on, each Obsidian workspace name gets its own saved layout.

## Bookmarks

When **Save layouts with graph bookmarks** is on, bookmarking a graph tab also stores that view’s node positions. Reopening the bookmark restores the saved layout for that bookmark. Several graph bookmarks can keep distinct layouts at the same time.

## Find

**Find node in graph** (`Mod+Y`) searches the nodes currently rendered in the graph by file name or path. Choosing a result blinks that node. The camera does not pan or zoom.

## Rotate

The graph controls panel includes a **Rotate** section:

- buttons rotate the layout by 15° counter-clockwise or clockwise
- the slider sets an absolute angle from 0° to 360°

Rotation is around the layout centroid. Pinned nodes stay fixed.

## Pins

When a graph leaf is active, the note context menu can **Pin node** or **Unpin node**. A pinned node stays in place while the rest of the graph moves, including during rotation.

## Custom view

A custom view is a local graph of one note and its neighbors.

From the global graph, right-click a node and choose **Custom view**, then depth 1, 2, or 3.

From a note, the file menu and the command **Open custom view for current note** (`Mod+Shift+Y`) open an overlay on that note. The overlay uses **Default depth** from settings. Depth buttons **1 / 2 / 3** change the hop count after the view is open.

The view reuses filters, color groups, and forces from the graph chosen by **Source graph bookmark**. If no bookmark is selected, it uses the current global graph options. Direct neighbors are included even when they were missing from the last saved layout. Text fade is set to the minimum so labels stay readable.

By default the overlay uses the normal graph layout and physics. **Reference graph positions** places nodes at the relative coordinates saved in the source graph. That mode stays off until you turn it on.

Custom views do not overwrite the saved main-graph layout. Each open note can keep its own overlay while you switch tabs.

## Simulation commands

**Run graph simulation** and **Stop graph simulation** appear only when **Enable graph simulation commands** is on. Changing that setting requires a restart.

## Stored data

Layouts, pins, and options are stored in the plugin `data.json`. That file includes note paths. See [SECURITY.md](../SECURITY.md).
