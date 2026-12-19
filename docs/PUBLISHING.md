# Publishing checklist

This fork is meant to be installed manually or through BRAT until it has its own community listing. Do not publish it as a drop-in replacement for Sanqui’s `persistent-graph` plugin.

## Before a release

1. Confirm `manifest.json`, `package.json`, and `versions.json` share the same plugin version.
2. Confirm `manifest.json` uses id `persistent-graph-plus` and `"isDesktopOnly": true`.
3. Run `npm ci` and `npm run build`.
4. Install `main.js`, `manifest.json`, and `styles.css` into a test vault at `.obsidian/plugins/persistent-graph-plus/` and check save, restore, find, rotate, pin, and custom view.
5. Keep `data.json` out of the commit and out of the release assets. It contains note paths.
6. Refresh README screenshots from [`demo-vault/`](../demo-vault/) if the UI changed. Build the plugin into that vault before capturing.

## GitHub release

1. Tag the commit with the manifest version, for example `0.4.0`. The release workflow runs only for tags shaped like `*.*.*`.
2. The workflow installs with `npm ci`, builds, and creates a **draft** release with `main.js`, `manifest.json`, and `styles.css`.
3. Review the draft, then publish it.

## BRAT

After the repository is public, users can add the repository URL in BRAT and enable **Persistent Graph Plus**.

## Community plugins

A community listing needs a unique plugin id and a review. This project currently uses `persistent-graph-plus` and should stay on manual install or BRAT unless that listing is submitted and accepted.

## Migration from `persistent-graph`

Version 0.4.0 changed the plugin id from `persistent-graph` to `persistent-graph-plus`. Obsidian treats that as a different plugin:

- install into `.obsidian/plugins/persistent-graph-plus/`
- enable the new plugin
- saved layouts from the old folder are not loaded automatically
- command IDs and hotkeys use the new prefix `persistent-graph-plus:`

## Demo vault

[`demo-vault/`](../demo-vault/) is a sample English vault used for documentation screenshots. Runtime files such as `workspace.json` and the plugin `data.json` are gitignored. Rebuild the plugin and copy `main.js` into the vault before opening it for new captures.
