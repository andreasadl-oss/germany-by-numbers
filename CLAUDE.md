# Germany by Numbers

See `CONTEXT.md` for the domain glossary, `README.md` for an overview and `CODING_STANDARDS.md` for the house rules.

## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues on `andreasadl-oss/germany-by-numbers`. See `docs/agents/issue-tracker.md` for the commands.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `CONTEXT.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Commit messages

When you commit an implementation, list in the commit body the verification you ran (the commands and their results), so reviewers who weren't in the session can see it.

## Browser

To drive the site in a browser outside `npm test` (QA, screenshots), import `servedSite`, `launch` and `open` from test/harness.ts; a bare `chromium.launch()` finds no browser in cloud sessions.

## This repository is public

Everything here (code, docs, commit messages, issues, pull requests, workflow logs) can be read by anyone. Write it for a public audience:

- No outreach plans, private intentions or opinions about named people (who we plan to contact, show the site to, or ask for feedback).
- No personal details: email addresses, private names, contact information.
- No secrets: tokens, passwords, API keys, request headers. Destatis credentials live only in repository secrets (see `docs/DESTATIS_SETUP.md`).

Private planning stays in the maintainer's own notes, outside the repository.
