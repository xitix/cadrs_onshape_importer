# Importer sources

This directory preserves the modifiable source of the **cadrs Onshape Importer 0.1.10**
AppImage. The AppImage in `~/AppImages/cadrs_onshape_importer.appimage` is the locally built
artifact from commit `d265fc3003dd069003f3f60458df2f4539f3354a` of
[`xitix/cadrs`](https://github.com/xitix/cadrs) (branch `onshape-importer-v2`, tag
`onshape-importer-v0.1.10`, based on upstream `rvdende/cadrs` commit `445a6deb`).
For the full evidence (hashes, release-vs-local difference, what was left out) see
[`../docs/SOURCES.md`](../docs/SOURCES.md).

The full checkout used for the local build is kept at `sources/cadrs-fork/` (gitignored, about
8.7 GB, with `node_modules` and the Rust target cache). `scripts/build-appimage.sh` overlays this
snapshot onto it, builds the AppImage and copies it into `builds/`. See
[`../builds/README.md`](../builds/README.md).

## Layout

| Path | Contents |
| --- | --- |
| `importer/tools/onshape/` | Electron desktop app (`desktop/*.js`, `desktop/ui/`, tests, `package.json`, `package-lock.json`), `build.sh`, `onshape.sh`, e2e check, Python/JS helpers, README, PUBLISH |
| `importer/crates/cadrs_onshape/` | Rust importer crate (`src/`, `examples/`, `Cargo.toml`) |
| `importer/.github/` | `ISSUE_TEMPLATE/onshape-import.yml`, `ISSUE_TEMPLATE/cadrs-feature-request.yml`, `workflows/onshape-importer-app.yml` |
| `importer/patches/` | `cadrs_core-pattern-include-seed.patch` (required), `cadrs_core-onshape-branch.patch` (full reference), `README.md` |
| `importer/ORIGIN`, `importer/SHA256SUMS` | Ref/version metadata and per-file checksums |
| `importer/LICENSE-MIT`, `importer/LICENSE-APACHE` | Upstream licenses for the preserved cadrs sources |

Not here: the cadrs kernel/workspace, `crates/cadrs_solidcraft`, `node_modules`, `dist`,
`target`, compiled binaries, AppImages, or `.git`. `~1.7 MB` on disk, 92 files (91 checksummed). Check the snapshot with:

```sh
(cd sources/importer && sha256sum -c SHA256SUMS)
```

## Rebuild

The importer is not standalone: it links against the cadrs workspace, and the branch changes
two files in `crates/cadrs_core`. Choose one of:

### A. Build the exact fork ref

```sh
git clone https://github.com/xitix/cadrs.git
cd cadrs
git checkout onshape-importer-v0.1.10       # d265fc30
tools/onshape/build.sh                      # -> tools/onshape/desktop/dist/cadrs Onshape Importer-0.1.10.AppImage
```

`tools/onshape/build.sh --run` starts from source; `--test` runs the JS checks (Rust tests
too with `CADRS_TEST_RUST=1`). Needs Node.js 18+ (CI: 22), npm, a Rust toolchain (pinned in
`rust-toolchain.toml`) and the usual Linux Electron libraries.

### B. Overlay onto a cadrs checkout at `445a6deb`

From the root of a cadrs checkout at `445a6deb768bb3b3497c05c5ec56d8971e5d0ffc`:

```sh
SNAP=/path/to/cadrs_onshape_importer/sources/importer
cp -a "$SNAP/tools/onshape/." tools/onshape/
cp -a "$SNAP/crates/cadrs_onshape/." crates/cadrs_onshape/
cp -a "$SNAP/.github/." .github/
git apply "$SNAP/patches/cadrs_core-pattern-include-seed.patch"
(cd tools/onshape/desktop && npm ci --no-audit --no-fund)
tools/onshape/build.sh
```

Do **not** apply `cadrs_core-onshape-branch.patch` here: its dev-dependency hunk expects the
non-vendored `crates/cadrs_solidcraft/`. See `importer/patches/README.md`. Builds are not
byte-reproducible: the local AppImage (`0a83e384…`) and the CI release asset (`e434d8c2…`) are
different builds of the same commit.
