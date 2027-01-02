**[简体中文](CONTRIBUTING.zh-CN.md)**

# Contributing to LifeLog

LifeLog uses the [MIT license](LICENSE). Third-party files keep their own terms. By contributing, you confirm you have permission to submit your work under the project license.

## Set up your change

Use Node.js 22.13+, npm and Rust. Run `rustup target add wasm32-unknown-unknown`, `npm ci` and `npm run dev` at the repository root. See [platform builds](docs/en/BUILD.md) for native SDKs and distribution requirements.

Branch from `main` using `feat/<topic>`, `fix/<topic>` or `docs/<topic>`. Limit each PR to related files and explain the original behavior, change and verification. Avoid force-pushing shared branches. Keep private predecessor history separate from the public repository.

## Privacy and test data

Keep application source and personal data in separate repositories. Reproduce problems with synthetic data. Exclude personal records, backups, databases, addresses, tokens, signing files, deployment settings and device identifiers. Review screenshots and logs manually. Use GitHub's private commit email. Ignoring an already committed file does not remove it from history.

## Keep translations together

English is the default. Pair files of the same name in `docs/en/` and `docs/zh-CN/`. Pair README, CONTRIBUTING, CHANGELOG and SECURITY at the root with their `.zh-CN.md` counterparts. Add, edit, rename or delete both versions in the same PR. Link to the other language on the first line. Prefer local links in the reader's language. Acceptance, platform testing and performance guides under `docs/testing/` remain Chinese only. Keep historical run reports and raw timing logs out of the tree.

Run `npm run docs:check` to check pairs, language links and local references. CI also compares changed paths. For a spelling-only fix, review the translation and add a separate line starting with `Docs-translation-reviewed:` followed by a specific reason in the PR body. Use this only when the other language requires no change. Review commands, versions, links and warnings manually. README follows development and highlights differences from stable. Release notes link to the matching tag.

## Verify

- Run `npm run lint`, `npm run check` and `npm test` for app changes. Cover storage, restore, time boundaries and concurrent sync with regression tests. Avoid duplicating implementation details in tests for copy changes.
- Core UI changes also need `npm run test:ui` against `dist-web` with Chrome or `CHROME_PATH`, plus `npm run test:e2e`. Install Chromium with `npx playwright install chromium`. The E2E script builds Web before running. With WebKit and Firefox installed, run `npm run test:e2e:all`. See [Web tests in Chinese](docs/testing/WEB.md).
- For timer, sync, backup, CLI or skill changes, use isolated [acceptance fixtures and procedures in Chinese](docs/testing/ACCEPTANCE.md). Distinguish scripted checks, model conversations, simulated services, emulators and physical devices. Publish only redacted steps and conclusions.
- Run `npm run desktop:test` for native code in `src-tauri` or `native`. Before a release candidate run `npm run verify` for privacy patterns, documentation, types, localization, platform boundaries, version mapping, shared tests, a workflow subset and builds of five frontend targets. Verify native compilation, notifications, sleep and widget behavior separately. Read-only CI needs no personal repository token, private signing material or physical device.

## Code conventions

Keep replaced implementations in `legacy/` for explicit comparison tests. Production code and CLI metadata must never import that directory. Run `npm run platform:check` to check source dependencies. Frontend and widget builds also reject resolved legacy modules. Keep independent regression cases with synthetic inputs and expected results so they continue to work after the reference code is removed.

Use `getPlatform()` for storage, networking, files, credentials and lifecycle services. Reuse shared business transactions, compare-and-swap checks, recovery and conflict handling. Keep `release-candidate.json`, platform version mappings, application IDs and data compatibility in sync. Check generated assets with `npm run build:check` for each target.

## Localization

LifeLog follows the system language by default and keeps overrides local. Language changes leave records and time zones untouched. Put resources in `locales/zh-CN.ts` and `locales/en.ts`. The `lib/i18n` helpers handle locale selection and formatting. Chinese keys provide fallback text. The UI loads English on demand through `lib/i18n/load-locale.ts` and the Web service worker caches it for offline use. CLI, widget runtime and tests register English through `provideEnglishCatalog`. React uses `useI18n().tr`. Native menus reuse these resources. The OS controls its own prompts and pickers.

In `locales/zh-CN.ts`, write a source message once when its key and fallback are identical. Keep pairs only for existing overrides. Add the matching English entry in `locales/en.ts` and preserve the order of existing messages.

- Preserve user content. Use parameters and plural rules instead of concatenated fragments. Use stable IDs for control flow. Keep translation strings and user data out of raw HTML.
- Use stable error codes with safe arguments. Translate at the display boundary and keep unknown system diagnostics intact.
- Use `--lang en`, `--lang zh-CN` or `TIMEFLOW_LANG` for CLI output. The JSON protocol is language independent. Times use a 24-hour clock.
- Run `npm run i18n:check`, `npm run check` and relevant regression tests. For a new language, update resources, resolution, UI and CLI together. Check long strings and narrow screens. Never bypass missing entries with type assertions.

## Source checks and export

Run `npm run privacy:check` to scan tracked and non-ignored new files. Add `-- --committed` for the HEAD snapshot. The scanner reports paths, line numbers and rules while hiding matched values. Review third-party notices, runtime assets, signing material and earlier commits separately. Revoke exposed credentials before cleaning copies.

README screenshots belong in `docs/screenshots/`. Vite copies `public/` into application builds. Use synthetic records, check pixels and metadata, then update the exact path and SHA-256 in [reviewedScreenshots](scripts/source-privacy.mjs). CI scans committed files before installing dependencies.

For a source export, start with a clean tree, an existing parent directory and an unused destination.

```sh
npm run source:export -- /path/to/new-source-export
```

The exporter uses the current Git tree to create a directory, ZIP, per-file SHA-256 manifest and archive checksum. It excludes Git history, identities, refs, ignored files and local signing configuration. It rejects symlinks, submodules and attributes that change archived contents. Never upload the whole development directory. Passing checks does not authorize publication.

## Feedback

[Report a bug](https://github.com/King-ty/LifeLog/issues) with the version, OS, steps and expected result. Use the [security reporting process](SECURITY.md) for sensitive issues.
