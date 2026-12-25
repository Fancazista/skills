# Security policy

## Supported versions

Only the latest commit on `main` receives security fixes. Older commits and forks are not supported.

## Reporting a vulnerability

Do not open public GitHub issues, discussions, or pull requests for security vulnerabilities.

Submit reports privately through [GitHub Security Advisories](https://github.com/Fancazista/skills/security/advisories/new).

Include enough detail to reproduce the issue.

- Affected file, script, skill, hook, or MCP entry.
- Steps to reproduce.
- Expected behavior and actual behavior.
- Potential impact, such as secret exposure, unintended command execution, or file overwrites.

Never include API keys, tokens, cookies, or personal credentials in a report. Rotate exposed secrets before reporting.

A single author maintains this repository on a best-effort basis, so there is no fixed response time.

## Scope and boundaries

This plugin can ship shell scripts, CLIs, lifecycle hooks, and MCP server definitions. Review executable code, `hooks.json`, and `mcp_config.json` before enabling updates on your machine.

Report vulnerabilities in upstream tools directly to their maintainers.

- Google Antigravity, the `agy` CLI, and the Antigravity IDE.
- Bun and Node.js.
- Third-party MCP servers and external services referenced by configurations.
