## Vendored Repositories

This project vendors external repositories under `repos/` (referenced as `@repos/`).

- Use vendored repositories as **read-only reference material** when working with related libraries.
- Prefer examples, module structures, and patterns from the vendored source code over web searches or guessed code.
- Do not edit files under `repos/` unless explicitly instructed.
- **Do not import from `repos/`**.
— application code must continue importing normally from standard package dependencies (`"effect"`).

### Effect-Specific Guidance
- **Always read `@repos/effect/LLMS.md` first before writing any Effect code.**
- Check **`agent-patterns/effect-*`** for domain-specific rules (schemas, HTTP, CLI, MCP) before writing code.