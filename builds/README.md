# Local builds

## 2026-12-15 — local rebuild of 0.1.10

| | |
|---|---|
| File | `cadrs_onshape_importer-0.1.10-local-20261215.AppImage` |
| Size | 133,543,907 bytes |
| SHA-256 | `f11f295b8b64a6e1b3a2732dc9fe47d2614b6ad6c0f5ffdaecad325c650eea24` |
| App version | 0.1.10 (`sources/importer/tools/onshape/desktop/package.json`) |
| Embedded `cadrs-onshape` | rebuilt from `crates/cadrs_onshape` (SHA-256 `d279379f679f7fd2b63dcde50396b5fe086ad648aa38d5950cc670f7ef909093`) |
| Source checkout | `sources/cadrs-fork` at `d265fc3003dd069003f3f60458df2f4539f3354a` (branch `onshape-importer-v2`, tag `onshape-importer-v0.1.10`), overlaid with `sources/importer/` |
| Build command | `CADRS_OFFLINE=1 scripts/build-appimage.sh` |
| Build log | `builds/logs/build-20261215-120619.log` |
| Tests | app tests: 99 passed, 0 failed; `cargo build --release -p cadrs_onshape`: finished in 6m45s |
| Packaging | electron-builder 25.1.8, Electron 33.4.11, x64 |

This is a fresh build of the **same 0.1.10 importer code** that was installed before. The
extractor (`bin/onshape-extractor.mjs`) is a separate Node CLI and is not bundled in this
AppImage.

The previously installed AppImage was **not** replaced:

| Installed file | SHA-256 |
|---|---|
| `~/AppImages/cadrs_onshape_importer.appimage` (old local build, 2026-11-27) | `0a83e3843c201333ca7f624265f587d75b21dd67a328e238803326d21d5437d5` |
| `builds/cadrs_onshape_importer-0.1.10-local-20261215.AppImage` (new) | `f11f295b8b64a6e1b3a2732dc9fe47d2614b6ad6c0f5ffdaecad325c650eea24` |

To install the new build manually, copy it over the launcher target and keep a backup:

```sh
cp ~/AppImages/cadrs_onshape_importer.appimage \
   ~/AppImages/cadrs_onshape_importer-0.1.10-old-20261127.appimage
cp builds/cadrs_onshape_importer-0.1.10-local-20261215.AppImage \
   ~/AppImages/cadrs_onshape_importer.appimage
```

The AppImage is gitignored; the checksum is recorded above and in the adjacent `.sha256` file
(also ignored). Build logs, caches and the full source checkout stay local.
