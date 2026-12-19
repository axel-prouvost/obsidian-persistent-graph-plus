# Security policy

## Reporting

Report a vulnerability privately to the repository maintainer. Do not open a public issue for an unfixed security problem.

Include the plugin version, Obsidian version, and a short description of the impact. Do not include vault contents, note paths, or `data.json`.

## What this plugin stores

Persistent Graph Plus writes layout state to:

```text
<vault>/.obsidian/plugins/persistent-graph-plus/data.json
```

That file can contain:

- note paths used as node ids
- pinned note paths
- saved graph filters and display options
- per-workspace and per-bookmark layouts

Treat `data.json` as vault metadata. Do not commit it, paste it into issues, or attach it to a public report.

## What this repository should not contain

- API tokens, cookies, or other secrets
- personal vault notes
- plugin `data.json` files
- machine-specific Obsidian workspace state

The sample vault in `demo-vault/` is fictional documentation material. Its runtime `data.json` and workspace files stay local.

## Scope notes

The plugin patches internal Obsidian graph and bookmark behavior so layouts can be saved and restored. Those hooks stay inside the Obsidian desktop app. A malformed or unexpected `data.json` is ignored or reduced to safe defaults when settings are loaded.
