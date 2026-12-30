# Contributing

PromeFTP is distributed under the MIT License. By submitting a contribution,
you agree that it may be distributed under the same license. Submit only code,
documentation, and assets that you have permission to contribute. Preserve
third-party copyright and license notices when changing dependencies.

Before a release, follow [`docs/RELEASE.md`](docs/RELEASE.md) and verify that
the app bundle contains `LICENSE` and `THIRD-PARTY-NOTICES.md`.

## Repository layout

- `src/main/` contains the Electron entry point, preload bridge and window state. `src/renderer/` contains both pages, their styles, scripts and translations.
- `src/agent/`, `src/auth/`, `src/ssh/`, `src/sftp/` and `src/sync/` group connection and settings code. Windows path and updater helpers live in `src/platform/`.
- `scripts/build-macos.sh` and `npm run build:windows` preserve the `src/` and `assets/` trees inside the app. Keep test fixtures, build outputs and local configuration outside those trees. Platform binaries are built from `native/`.
- `docs/` holds English guides and the roadmap. Translations are under `docs/ko/`, `docs/ja/` and `docs/zh-CN/`. Keep the language selectors and the links in `llms.txt` up to date.
- Keep `updates/` and `skills/promeftp/` at their published paths. Installed clients use those URLs.

Run `npm ci`, then `npm start` for development or `npm test` for the test suite.
