# Fanca

Personal plugin for Google Antigravity, including the Antigravity app, the `agy` CLI, and the Antigravity IDE.

This repository holds skills, custom agents, rules, lifecycle hooks, MCP server configurations, CLIs, scripts, and UI themes in one plugin.

## Install

Install the plugin with the Antigravity CLI.

```sh
agy plugin install https://github.com/Fancazista/skills
```

Without the CLI, clone the repository into the global plugins folder. This works for the Antigravity app, the Antigravity IDE, and the `agy` CLI.

macOS, Linux, or Git Bash:

```sh
git clone https://github.com/Fancazista/skills.git ~/.gemini/config/plugins/fanca
```

Windows PowerShell:

```powershell
git clone https://github.com/Fancazista/skills.git "$env:USERPROFILE\.gemini\config\plugins\fanca"
```

To enable the plugin inside one repository only, clone it into `.agents/plugins/fanca` at that repository root. To load it from another directory, add the parent folder containing `fanca/` to `entries` in `~/.gemini/config/plugins.json` or `.agents/plugins.json`.

## Standards

Verify and follow the official `/agy-customizations` and `/antigravity-guide` skills for current Google Antigravity plugin layout, manifest fields, hooks, rules, MCP servers, and theme standards.

## Compatibility

This plugin targets Google Antigravity. Support for other editors and coding tools may be added later.

## Validation

Install dev dependencies and run the full check suite (typecheck, lint, format check, plugin validator, and tests).

```sh
bun install --frozen-lockfile
bun run check
```

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. Report vulnerabilities using [SECURITY.md](SECURITY.md).

## License

Code, skills, scripts, and documentation are licensed under the MIT License. See [LICENSE](LICENSE).

`assets/logo.webp` is Copyright (c) 2026 Samuele Lucariello. You may display it to link to or describe this project. Do not use it to impersonate the author or imply endorsement.
