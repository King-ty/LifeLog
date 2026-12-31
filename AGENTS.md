# Project conventions

- Read CONTRIBUTING.md before making changes. Keep work on a focused feature branch after the initial source import.
- Preserve application IDs, open JSON data format, stable entity IDs, tombstones and three-way conflict handling.
- Use synthetic test data; never commit personal records, tokens, local deployment configuration, signing keys, profiles or device identifiers.
- New user-facing text must have both Chinese and English translations. Native APIs belong behind the platform boundary.
- English is the default for project guides. Add, edit, rename and remove both language versions in the same PR. Pair `docs/en/` with `docs/zh-CN/` and root README, CONTRIBUTING, CHANGELOG and SECURITY with their `.zh-CN.md` files. Keep `docs/testing/` in Chinese only. Check links and translated instructions with `npm run docs:check` and the review procedure in CONTRIBUTING.md.
- Run checks appropriate to the change. Before a release candidate run `npm run verify`; native builds and physical-device acceptance are separate.
- Do not infer authorization to push, change repository visibility, publish a website or create a Release. Follow the user's explicit task scope.
- Public development starts from this clean source history. Do not merge or copy private predecessor history or its Git metadata.
