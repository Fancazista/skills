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

- Use lowercase kebab-case folder names under `skills/<name>/SKILL.md` matching frontmatter `name`.
- Keep skill helper scripts self-contained with zero imports from `scripts/`.
- Put tests for skill helper scripts at `skills/<name>/scripts/*.test.ts` so `bun test` discovers them automatically.

## Local checks

Install dev dependencies once with Bun `1.4.4` (matching CI).

```sh
bun install --frozen-lockfile
```

Run the full check suite before opening a pull request.

```sh
bun run check
```

Individual scripts:

| Command | Tool | Purpose |
| --- | --- | --- |
| `bun run typecheck` | `tsc --noEmit` | Strict TypeScript type checking (including `.d.ts` files, no `skipLibCheck`) |
| `bun run lint` | `oxlint scripts skills` | Lint correctness and suspicious rules via `.oxlintrc.json` |
| `bun run fmt:check` | `oxfmt --check scripts skills` | Verify formatting via `.oxfmtrc.json` (`lf` line endings) |
| `bun run fmt` | `oxfmt scripts skills` | Format TypeScript files in place |
| `bun run validate` | `bun run scripts/validate.ts` | Validate manifest, hooks, MCP config, rules, skills, agents, and themes |
| `bun run test` | `bun test` | Run unit tests across `scripts/*.test.ts` and `skills/*/scripts/*.test.ts` |

On unprivileged Windows, the symlink-escape test in `scripts/validate.test.ts` is skipped via `it.skipIf(!CAN_CREATE_SYMLINK)`. Ubuntu CI runs it.

## Prose style

Keep documentation and descriptions direct and factual. Avoid filler words, em dashes, decorative emojis, and vague claims.
