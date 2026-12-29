# Contributing

Direct pushes to `main` are blocked. Open a pull request against `main` for every change.

## Pull request rules

- The `validate` GitHub Actions check (`bun run check`: typecheck, lint, format check, plugin validator, and tests) must pass before merge.
- All review conversations must be resolved before merge.
- Pull requests are squash merged only.
- Only the repository owner or an admin can approve and merge pull requests.

## Plugin standards

Always verify and follow the official `/agy-customizations` and `/antigravity-guide` skills before adding or changing plugin files. Use them as the source of truth for directory layout, `plugin.json` fields, hooks, rules, MCP servers, skills, agents, and themes.

## Skill conventions

- Put tests for skill helper scripts at `skills/<name>/scripts/*.test.ts` so `bun test` discovers them automatically.

## Local checks

Install dev dependencies once with Bun `1.4.4` (matching CI), then run the check suite before opening a pull request:

```sh
bun install --frozen-lockfile
bun run check
```

See `package.json` `scripts` for individual checks. On unprivileged Windows, the symlink-escape test in `scripts/validate.test.ts` is skipped via `it.skipIf(!CAN_CREATE_SYMLINK)`. Ubuntu CI runs it.

## Prose style

Keep documentation and descriptions direct and factual. Avoid filler words, em dashes, decorative emojis, and vague claims.
