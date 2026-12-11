# Contributing to LLM Lens

Thanks for helping! Bug reports, docs fixes, new providers and features are all welcome.

## Where to start

- **Bugs:** open an issue with steps to reproduce, or send a PR with a short description of the problem and the fix.
- **New features:** open an issue or a [Discussion](https://github.com/wgorzawski/llm-lens/discussions) first, so we can agree on scope before you spend time on it.
- **First contribution?** Pick an issue labelled [`good first issue`](https://github.com/wgorzawski/llm-lens/labels/good%20first%20issue) and leave a comment that you are on it.
- **Questions:** ask in [Discussions](https://github.com/wgorzawski/llm-lens/discussions), not in issues.

## Development setup

Requirements: Node.js 24 (see `.nvmrc`) and pnpm 11 (pinned in `package.json`; `corepack enable` picks it up).

```bash
git clone https://github.com/wgorzawski/llm-lens.git
cd llm-lens
pnpm install

# shared packages the apps import
pnpm --filter @llm-lens/types build
pnpm --filter @llm-lens/parsers build
pnpm --filter @llm-lens/instrument build
```

The fastest way to see the app with data is the static demo. It seeds a throwaway database with realistic traces, builds the app against it and serves the result:

```bash
pnpm demo:static          # build
pnpm demo:static:preview  # serve it locally
```

For normal development, copy `apps/api/.env.example` to `apps/api/.env`, set `JWT_SECRET`, then run the API and the web app in two terminals:

```bash
pnpm --filter @llm-lens/api dev   # http://localhost:3001
pnpm --filter @llm-lens/web dev   # http://localhost:3000
```

## Project layout

| Path | What it is |
|---|---|
| `packages/types` | Shared types: the `UnifiedTrace` schema and raw provider formats |
| `packages/parsers` | Provider logs to `UnifiedTrace`, pricing, PII masking |
| `packages/instrument` | The `@llm-lens/instrument` SDK published to npm |
| `apps/api` | Fastify API with SQLite |
| `apps/web` | Nuxt web app |
| `apps/e2e` | Playwright end-to-end tests |

## Before you open a PR

```bash
pnpm typecheck
pnpm --filter @llm-lens/parsers test
pnpm --filter @llm-lens/instrument test
pnpm --filter @llm-lens/api test
```

The pre-commit hook runs ESLint on staged files and the typecheck. CI runs the same checks plus a build on every PR.

- Keep PRs focused: one fix or feature per PR.
- Add or update tests for parser, pricing and SDK changes. Parser changes must not break existing tests.
- Update the README when you change behaviour, options or the API.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/), e.g. `feat(parsers): add Bedrock support` or `fix(web): keep filters after refresh`.

## Adding a provider

An **OpenAI-compatible** provider needs only:

1. an entry in `PROVIDERS` in `packages/types/src/trace.ts`,
2. its prices in `packages/parsers/src/pricing.ts`,
3. its id in `OpenAICompatibleProviderId` in `packages/instrument/src/core.ts`,
4. a colour in `apps/web/app/assets/css/tokens.css` and `traces.css`.

A provider with **its own format** also needs:

1. raw log types in `packages/types/src/providers/<provider>.ts`, exported from `packages/types/src/index.ts`,
2. a parser `packages/parsers/src/<provider>.ts` implementing `parse<Provider>Log(raw): ParseResult`, exported from `packages/parsers/src/index.ts`,
3. a `POST /traces/<provider>` handler in `apps/api/src/controllers/traces.controller.ts`,
4. tests in `packages/parsers/src/__tests__/<provider>.test.ts`.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
