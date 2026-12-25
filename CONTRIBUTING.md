# Contributing

Direct pushes to `main` are blocked. Open a pull request against `main` for every change.

## Pull request rules

- The `validate` GitHub Actions check must pass before merge.
- All review conversations must be resolved before merge.
- Pull requests are squash merged only.
- Only the repository owner or an admin can approve and merge pull requests.

## Plugin standards

Always verify and follow the official `/agy-customizations` and `/antigravity-guide` skills before adding or changing plugin files. Use them as the source of truth for directory layout, `plugin.json` fields, hooks, rules, MCP servers, skills, agents, and themes.

## Skill conventions

- Use lowercase kebab-case folder names under `skills/<name>/SKILL.md`.
- Put tests for skill helper scripts at `skills/<name>/scripts/*.test.ts` so `bun test` discovers them automatically.

## Local checks

Run validation before opening a pull request.

```sh
bun run scripts/validate.ts
```

## Prose style

Keep documentation and descriptions direct and factual. Avoid filler words, em dashes, decorative emojis, and vague claims.
