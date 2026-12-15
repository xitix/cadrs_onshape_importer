# Source provenance — cadrs Onshape Importer 0.1.10

**Short answer.** The installed AppImage
`~/AppImages/cadrs_onshape_importer.appimage` is the **locally built 0.1.10
artifact**. It is byte-identical to
`tools/onshape/desktop/dist/cadrs Onshape Importer-0.1.10.AppImage` from the source checkout,
which is a clean tree at commit `d265fc3003dd069003f3f60458df2f4539f3354a` of the fork
[`xitix/cadrs`](https://github.com/xitix/cadrs), branch `onshape-importer-v2`, tag
`onshape-importer-v0.1.10`. That commit is still the branch head and the tag on the public
fork (checked with `git ls-remote` on 2026-12-15). The importer source is preserved under
[`sources/importer/`](../sources/importer/), and its rebuild instructions are in
[`sources/README.md`](../sources/README.md).

It is **not** the AppImage attached to the GitHub release of the same tag: that is a separate
CI build with a different SHA-256 and a different embedded `cadrs-onshape` binary (although
the embedded Electron app code is identical). See [§5](#5-the-github-release-asset-is-a-different-build).

> **Update 2026-12-15.** The project and its build source were moved out of `business/` into
> `~/Documents/00_projects/cadrs_onshape_importer/`. The full checkout is now the gitignored
> `sources/cadrs-fork/` in that project, and the build caches are under `builds/.cache/`; the
> `~/Documents/business/_quarantine-20261210/...` paths below are where the sources were found
> and verified at analysis time. A fresh local build made after the move is recorded in
> [`builds/README.md`](../builds/README.md).

## 1. The artifact

| Item | Value |
| --- | --- |
| Path | `~/AppImages/cadrs_onshape_importer.appimage` |
| SHA-256 | `0a83e3843c201333ca7f624265f587d75b21dd67a328e238803326d21d5437d5` |
| Size | 133,543,395 bytes |
| mtime | 2026-11-27 14:51:31 +0200 |
| Format | ELF AppImage type 2 (`AI\x02`); squashfs at offset 188392; AppImage runtime version `effcebc` |
| App version | 0.1.10 (`X-AppImage-Version=0.1.10` in the embedded desktop entry; `package.json` in the asar) |
| Byte-identical local copy | `~/Documents/business/_quarantine-20261210/admin_local_tools/CADrs_linux_buids/cadrs/tools/onshape/desktop/dist/cadrs Onshape Importer-0.1.10.AppImage` (same SHA-256, size, 2026-11-27 14:50:29 +0200) |

`effcebc` is the AppImage **runtime** version printed by `--appimage-version`, not the app
version.

## 2. Source ref

| Item | Value |
| --- | --- |
| Fork (public) | <https://github.com/xitix/cadrs> |
| Upstream | <https://github.com/rvdende/cadrs> |
| Branch | `onshape-importer-v2` |
| Commit | `d265fc3003dd069003f3f60458df2f4539f3354a` — "Onshape importer: read the report from the run folder (0.1.10 regression fix)", 2026-11-27T14:51:19+02:00 |
| Tag | `onshape-importer-v0.1.10` (lightweight tag on that commit) |
| Merge-base with upstream `main` | `445a6deb768bb3b3497c05c5ec56d8971e5d0ffc` |
| Local checkout | `sources/cadrs-fork/` in this project (moved on 2026-12-15 from `~/Documents/business/_quarantine-20261210/admin_local_tools/CADrs_linux_buids/cadrs`) |
| App version | 0.1.10 (`tools/onshape/desktop/package.json`) |
| Rust workspace version | 0.2.9 (root `Cargo.toml`; this is the `cadrs-onshape` CLI's version string, not the AppImage version) |

Verification on 2026-12-15:

```text
$ git ls-remote fork 'refs/heads/onshape-importer-v2' 'refs/tags/onshape-importer-v0.1.10'
d265fc3003dd069003f3f60458df2f4539f3354a	refs/heads/onshape-importer-v2
d265fc3003dd069003f3f60458df2f4539f3354a	refs/tags/onshape-importer-v0.1.10
```

The checkout was clean at that commit (`git status --porcelain` empty, `git diff --quiet HEAD`
exit 0), so the files copied into the snapshot are exactly the committed files.

Other local candidates checked: `_quarantine-20261210/development/onshape-cadrs` contains only
an empty `DOC/` directory; `business/cadrs-src` and `business/cadrs-upstream-main` are checkouts
of upstream `main`, not the importer branch. The quarantine checkout above is the fixpoint:
it is on `onshape-importer-v2` at the tagged commit and its build directory contains the exact
AppImage that was installed.

## 3. Evidence that the installed AppImage was built from this source

### 3.1 Build chain

`tools/onshape/build.sh` (the same script the CI workflow runs) does, in order:

1. run the Node app tests (`node --test "test/**/*.test.js"`);
2. `cargo build --release -p cadrs_onshape` in the cadrs checkout;
3. copy `target/release/cadrs-onshape` to `tools/onshape/desktop/bin/cadrs-onshape`;
4. install Electron/electron-builder if `node_modules/electron` is missing;
5. run electron-builder (`--linux dir AppImage`) in `tools/onshape/desktop`, writing
   `dist/linux-unpacked/` and `dist/cadrs Onshape Importer-0.1.10.AppImage`.

The package metadata is `tools/onshape/desktop/package.json`: `"version": "0.1.10"`, so the
AppImage filename and `X-AppImage-Version` come from that file.

### 3.2 Local build outputs

| Artifact (in the source checkout) | SHA-256 | Size / mtime |
| --- | --- | --- |
| `tools/onshape/desktop/dist/linux-unpacked/resources/app.asar` | `ccafecc566db6fa1fc02c1ea2bc219ce53fc2f0b0055b6c9e4877f1c6df90534` | 175,696 B, 2026-11-27 14:50:13 |
| `tools/onshape/desktop/dist/linux-unpacked/resources/bin/cadrs-onshape` | `53b032e25adf50e328a1d7bbc1ad6cb2db030ba5b6ccac554e305842460f88c9` | 129,816,200 B, 2026-11-27 14:50:13 |
| `tools/onshape/desktop/dist/linux-unpacked/cadrs-onshape-importer` (Electron runtime) | `ee99780b5878638df40bf577cfcdbc3c157b0b3581ada099a13db446f1af84d8` | 186,312,608 B |
| `tools/onshape/desktop/dist/cadrs Onshape Importer-0.1.10.AppImage` | `0a83e3843c201333ca7f624265f587d75b21dd67a328e238803326d21d5437d5` | 133,543,395 B, 2026-11-27 14:50:29 |
| `target/release/cadrs-onshape` | `53b032e25adf50e328a1d7bbc1ad6cb2db030ba5b6ccac554e305842460f88c9` | 129,816,200 B, 2026-11-26 22:52:25 |
| `tools/onshape/desktop/bin/cadrs-onshape` | `53b032e25adf50e328a1d7bbc1ad6cb2db030ba5b6ccac554e305842460f88c9` | 129,816,200 B, 2026-11-27 14:50:08 |

The installed file has the same SHA-256 as the dist AppImage and a later mtime
(14:51:31 vs 14:50:29), i.e. it is a copy of that build output.

Time ordering of the final 0.1.10 build (all 2026-11-27 +0200, except the Rust binary):
`desktop/main.js` mtime 14:49:53 → `package.json` 14:49:59 → `desktop/bin/cadrs-onshape`
14:50:08 → `dist/.../app.asar` 14:50:13 → dist AppImage 14:50:29 → commit `d265fc30`
14:51:19 → installed copy 14:51:31. The commit timestamp is after the build; the packaged
files match the committed files byte-for-byte, so the commit records the built working tree.

### 3.3 Re-extracted from the installed AppImage

The `.extract/` directory in this repo is scratch and may be deleted; it was not trusted as
evidence. The installed AppImage was extracted again from scratch:

```sh
./cadrs_onshape_importer.appimage --appimage-offset   # 188392
unsquashfs -o 188392 -d <tmp>/root cadrs_onshape_importer.appimage
```

The fresh extraction was compared with the existing `.extract/squashfs-root/`; these were
identical: `resources/app.asar`, `resources/bin/cadrs-onshape`,
`resources/{scrape.js,query.py,fs_decode.py}`, the Electron runtime
`cadrs-onshape-importer`, and `AppRun`. Against `dist/linux-unpacked/`, the AppImage contains
the same resources and runtime; the unpacked directory only lacks the AppImage wrapper files
(`AppRun`, `.desktop`, icon, `usr/`).

### 3.4 Packaged JavaScript vs the source at HEAD

`resources/app.asar` in the installed AppImage has SHA-256
`ccafecc566db6fa1fc02c1ea2bc219ce53fc2f0b0055b6c9e4877f1c6df90534` (the same file as in
`dist/linux-unpacked`). Its 16 packaged JS/HTML files are byte-identical to the files at
`d265fc30` under `tools/onshape/desktop/`:

| File (in app.asar and in `sources/importer/tools/onshape/desktop/`) | SHA-256 |
| --- | --- |
| `bugreport.js` | `f41c22659c7dbd397ef3ec198baa7b4c30e59707072159c74a95d383c5b61b9f` |
| `chrome.js` | `af13ec49e2f3e054d2675024b1c66623666c0ae6a944629b1766241120732383` |
| `comparereport.js` | `7955c1555959621f95dee6591d4ebeeb1e6d0ef4b5f0d0347250a4708da15c31` |
| `exports.js` | `7721f79cf9ec1d4485c9091297481b68c555afc6fc8488ec58313ab0b55362b9` |
| `fsanalyze.js` | `31b05c0b22e7bc4191e6d0cf6bae21813f3965164281e0e4143b90184eee4a0a` |
| `issues.js` | `bde9ade28a7678c92ce6353e73027d55b134e36c65648988caa5206ff333565d` |
| `main.js` | `17e551b7c24d130b238cb19ec39d201ee702e61f46a78c84a0427391a885afb9` |
| `mdhtml.js` | `5f8b6ebf42f198858e0794f7f1093908ba953e775e3aa6cda3f71520a6f3e4fb` |
| `onshape-preload.js` | `5121da287fdc36dbc0eb1f311936c72fb74db8539b6148d17e67d8ad1eb157f7` |
| `operations.js` | `4d2ed69d1f90f1a57e0d016734bdb8eac857f9916de598486961e382586edab9` |
| `preload.js` | `d418cb7d88ad364ba10049603b7cf6991a1cfcd49e4ee425a47cc127309932b2` |
| `receiver.js` | `02ad6d837e1d05a6f514803f4ad58192cba18fc03ec0668caf0042993efd3db4` |
| `reportfiles.js` | `f1b3d2dcd10f771bab99b02936ec42ed6fab1461215e4e91b2c66d9f183c2006` |
| `reports.js` | `aa132637c826547aa90c2af6bf511e34bc7182693845aec73b981a3222097430` |
| `tickets.js` | `6fdd825fcd30c2ec77d6a7bb35219c9eccf04dae828dc0a01f0c667ccd3a2191` |
| `ui/index.html` | `d69f6975e3ab3d23e56cc1d59c7cb0aaeb858d33567ffef684358d98b30d2215` |

The remaining file in the asar is a reduced `package.json` (238 bytes) that keeps `name`,
`version` (`0.1.10`), `description`, `main`, `private` and `license` and drops the
`scripts`/`build`/`devDependencies` sections and the electron-builder inputs. The full source
`package.json` at HEAD has SHA-256
`06a968931c7678f9296bc869d548a2f34cfe3d0be1c50f64d060dd6befb1fb64`. Among the files that are
packaged, the only difference from the source tree is that reduced `package.json`. Tests,
`package-lock.json` and `.gitignore` are not packaged (the `build.files` whitelist only
selects runtime files); the binary, `scrape.js`, `query.py` and `fs_decode.py` are packaged as
`extraResources`.

### 3.5 Packaged `cadrs-onshape` binary

The installed AppImage embeds
`resources/bin/cadrs-onshape` with SHA-256
`53b032e25adf50e328a1d7bbc1ad6cb2db030ba5b6ccac554e305842460f88c9` (129,816,200 bytes). The
same hash is found at:

- `tools/onshape/desktop/bin/cadrs-onshape` in the source checkout (copied by `build.sh`);
- `target/release/cadrs-onshape` in the source checkout;
- `tools/onshape/desktop/dist/linux-unpacked/resources/bin/cadrs-onshape`.

`target/` is Cargo build output (git-ignored, 6.1 GB here), not source; it is excluded from
the snapshot and is not a Git object. The link from this binary to the Rust sources is:

- The last commit on the branch that touches Rust sources is `a4ae6df2` ("always write the
  .cadrs package, and issue templates"); every later commit (through `d265fc30`) touches only
  `tools/onshape/`, `.github/` and the app `package.json`. No file under
  `crates/cadrs_onshape/` or `crates/cadrs_core/` is newer than the `target/release` binary.
- A functional check confirms the built binary contains `a4ae6df2`'s behaviour:
  `cadrs-onshape list --json --data-dir <empty dir>` prints JSON
  (`{"documents":[]...}`), the parsing change that commit introduced.
- `cadrs-onshape` has no `--version` flag; the CLI string `cadrs-onshape 0.2.9` in the binary
  is the Rust workspace version, not the app version.

Not verified: a byte-reproducible rebuild of this binary. The Rust build output depends on
toolchain/environment; the GitHub CI build from the same commit produced a different binary
(§5). The source-level behaviour is verified, the local artifact chain is verified by hash.

### 3.6 Packaged extra resources and Electron runtime

| Resource | SHA-256 | Matches |
| --- | --- | --- |
| `resources/scrape.js` | `5ec5b789c945c0fc0cf2fac649c7f425dd10c42985a15a195fbf8b1ce026fc6d` | `tools/onshape/scrape.js` at HEAD |
| `resources/fs_decode.py` | `387299f24ccbc71fbbbe436134e6a66224d53fa547a93d0b73364e73a43e47e2` | `tools/onshape/fs_decode.py` at HEAD |
| `resources/query.py` | `40ae483c3dbbc81e9e72beb78fc92928763173a9c866dcc17afd133f4ee4c18f` | `tools/onshape/query.py` at HEAD |
| Electron runtime `cadrs-onshape-importer` | `ee99780b5878638df40bf577cfcdbc3c157b0b3581ada099a13db446f1af84d8` | `dist/linux-unpacked/cadrs-onshape-importer` |

The Electron runtime is the one from the app's `node_modules/electron` (Electron 33 per
`package-lock.json`), not built from this repository.

## 4. Version markers

- Source: `tools/onshape/desktop/package.json` → `0.1.10`; commit message and tag
  `onshape-importer-v0.1.10`; `ORIGIN` in the snapshot.
- AppImage: filename `cadrs Onshape Importer-0.1.10.AppImage`, embedded desktop entry
  `X-AppImage-Version=0.1.10`, packaged `package.json` `0.1.10`.
- Rust: `cadrs` workspace and `cadrs_onshape` crate use `version.workspace = true` → 0.2.9 at
  this commit. So the importer *app* is 0.1.10 and the importer *binary* reports the cadrs
  workspace version 0.2.9.

## 5. The GitHub release asset is a different build

The fork has a release for the tag:
<https://github.com/xitix/cadrs/releases/tag/onshape-importer-v0.1.10> (published
2026-11-27T12:57:52Z), with asset `cadrs.Onshape.Importer-0.1.10.AppImage` (GitHub replaces
spaces in asset names with dots), size 133,903,757 bytes,
digest `sha256:e434d8c252b9058cba98e6a0ca909ee2c3e571f92b1ea095ff2968301f74436e`.

It came from the `Onshape importer app` workflow run
[46002144611](https://github.com/xitix/cadrs/actions/runs/46002144611): push event on tag
`onshape-importer-v0.1.10`, head `d265fc30`, created 2026-11-27T12:51:26Z, succeeded
12:57:55Z. (The local build's AppImage was written at 14:50:29 +0200 = 12:50:29Z, about a
minute before that CI run started.)

Comparison with the installed AppImage (both extracted on 2026-12-15):

| | Installed local AppImage | GitHub release asset |
| --- | --- | --- |
| SHA-256 | `0a83e384…d5437d5` | `e434d8c252b9058cba98e6a0ca909ee2c3e571f92b1ea095ff2968301f74436e` |
| Size | 133,543,395 B | 133,903,757 B |
| `resources/app.asar` | `ccafecc5…f90534` | `ccafecc5…f90534` (identical) |
| `resources/bin/cadrs-onshape` | `53b032e2…0f88c9` | `1aa19194fd1af359917eee01d23ee6ca089dcd6e38bae1d0d18d4f6f48de7cce` |
| Electron runtime | `ee99780b…f84d8` | `ee99780b…f84d8` (identical) |
| `scrape.js` / `query.py` / `fs_decode.py` | as above | identical to the local values |

So the release asset is the CI build from the same tag (workflow run 46002144611 above): its
app code is identical, while its compiled `cadrs-onshape` binary differs and the AppImage
container size differs. The installed file is the local build, **not** this release asset.
Anyone claiming a release download for `~/AppImages/...` would be wrong. The
release asset itself was downloaded only for this comparison and is not kept in the repo.
(The release binary was not otherwise reproduced from source.)

## 6. What is in this snapshot

Everything the importer app runs or is built from lives under
[`sources/importer/`](../sources/importer/) (92 files, ~1.7 MB on disk; 91 checksummed), preserving checkout-relative
paths. `sources/importer/ORIGIN` records the ref and
`sources/importer/SHA256SUMS` is a per-file manifest of the snapshot.

| Path in this repo | Files / bytes | Origin | Contents |
| --- | --- | --- | --- |
| `sources/importer/tools/onshape/` | 54 / 534,913 | `tools/onshape/` at `d265fc30` | Electron app (`desktop/*.js`, `desktop/ui/index.html`, tests, fixtures, `package.json`, `package-lock.json`, `.gitignore`), `build.sh`, `onshape.sh`, e2e check, Python/JS helper scripts, `README.md`, `PUBLISH.md` |
| `sources/importer/crates/cadrs_onshape/` | 28 / 738,682 | `crates/cadrs_onshape/` at `d265fc30` | The Rust importer crate: `Cargo.toml`, `src/*.rs` (import, features, sketch, eval, report, main, …), `examples/*.rs` |
| `sources/importer/.github/` | 3 / 7,748 | `.github/` at `d265fc30` | `ISSUE_TEMPLATE/onshape-import.yml`, `ISSUE_TEMPLATE/cadrs-feature-request.yml`, `workflows/onshape-importer-app.yml` |
| `sources/importer/patches/` | 3 files | generated | `cadrs_core-pattern-include-seed.patch` (required), `cadrs_core-onshape-branch.patch` (full reference diff), `README.md` |
| `sources/importer/ORIGIN`, `SHA256SUMS` | 2 files | generated | Machine-readable origin and snapshot checksums |
| `sources/README.md` | — | generated | Concise overlay/build instructions |

The snapshot was checked against the checkout: `diff -rq` reports no differences for
`tools/onshape` (with `node_modules`, `dist`, `bin` excluded) and for
`crates/cadrs_onshape`, and all three `.github` files compare equal. Tests and their
synthetic fixtures are included (`Test Cartridge` / `aaaaaaaa…` fixtures, not real project
data). `PUBLISH.md` is kept verbatim; it contains two absolute local paths from the original
author's machine.

### Cadrs_core patches

The fork changes `cadrs_core` in two functional places, both needed by the importer:

- `crates/cadrs_core/src/pattern.rs` — adds `PatternFeature.include_seed`;
- `crates/cadrs_core/src/rebuild/kernel_ops/pattern.rs` — a Part `Remove` pattern with
  `include_seed` also cuts and consumes the seed parts (Onshape counts the seed among the
  pattern instances).

`patches/cadrs_core-pattern-include-seed.patch` is the unified diff of those two files from
the merge-base `445a6deb..d265fc30`; it is what an overlay build must apply. The full diff of
`crates/cadrs_core` also adds a dev-dependency on the new `cadrs_solidcraft` crate and rewrites
`tests/reference_parts.rs` to use it; that is recorded in
`patches/cadrs_core-onshape-branch.patch` for reference, but it is not needed to build the
importer and would require vendoring SolidCraft, so the overlay instructions do **not** apply
it. Details are in [`sources/importer/patches/README.md`](../sources/importer/patches/README.md).
Both patches were dry-run with `git apply --check` against the base versions of the files.

## 7. What is not vendored, and why

| Excluded | Where it lives | Why |
| --- | --- | --- |
| The cadrs kernel workspace (root `Cargo.toml`/`Cargo.lock`, all `crates/*` except `cadrs_onshape`, `vendor/`, `libraries/`, `assets/`, `scenarios/`, `fixtures/`, `docs/`, `tools/` except `onshape/`) | cadrs checkout (8.7 GB with build dirs and `.git`) | Not importer code. The importer crate links against `cadrs_core`, `cadrs_sketch`, `cadrs_kernel` and their workspace deps; the two `cadrs_core` edits are preserved as a patch. Rebuild from a cadrs checkout at `445a6deb` (or the fork tag). |
| `crates/cadrs_solidcraft/` (new on this branch, 184 KB) | cadrs checkout | SolidCraft recipe translator; not used by the importer app or the `cadrs-onshape` binary. Its associated `cadrs_core` test/Cargo changes are only in the full reference patch. |
| `tools/onshape/desktop/node_modules/` (562 MB) | cadrs checkout | npm dependencies; reinstall with `npm ci` from the vendored `package-lock.json`. |
| `tools/onshape/desktop/dist/` (1.8 GB) | cadrs checkout | electron-builder output: unpacked Electron tree plus all AppImages 0.1.0–0.1.10. The installed AppImage is in `~/AppImages/`; artifacts are not source. |
| `tools/onshape/desktop/bin/` (124 MB) and `target/` (6.1 GB) | cadrs checkout | Compiled binaries and Cargo build output (git-ignored). `target/release/cadrs-onshape` is the source of the packaged binary (same hash as the AppImage's), but it is a build output and is not committed. |
| AppImage / Electron runtime | `~/AppImages/` and release | 133 MB AppImage and 186 MB Electron runtime; binaries, not source. |
| `_quarantine-20261210/admin_local_tools/onshape.sh` and `.onshape-state/` | quarantine | Machine-local launcher wrapper for this installation and its pid/log state; not part of the app. The app's own `tools/onshape/onshape.sh` is included. |
| Run data, scraped Onshape documents, `.extract/`, `reports/` | `~/work/...`, this repo | Private design data and scratch outputs. `.extract/` is git-ignored and was only re-extraction scratch; the source of truth is the AppImage + source ref above. |
| `.git` of the cadrs checkout | cadrs checkout | Not source content; the commit is recorded in `ORIGIN`. |

No `node_modules`, `dist`, `target`, compiled binary, `.git`, or AppImage is present under
`sources/`; the only executable files are the text scripts (shell, Python, Node) that are
executable in the original tree.

## 8. Rebuild / reproduce

### A. Exact fork build (recommended for reproducing the AppImage)

```sh
git clone https://github.com/xitix/cadrs.git
cd cadrs
git checkout onshape-importer-v0.1.10        # == d265fc3003dd069003f3f60458df2f4539f3354a
tools/onshape/build.sh                       # tests, cargo build, electron-builder
# -> tools/onshape/desktop/dist/cadrs Onshape Importer-0.1.10.AppImage
```

`tools/onshape/build.sh --run` builds and starts from source; `--test` runs the JS checks
(plus the Rust tests with `CADRS_TEST_RUST=1`). Requirements: Node.js 18+ (CI uses 22), npm,
a Rust toolchain (the repo pins it in `rust-toolchain.toml`), and the usual Linux Electron
libraries. The CI workflow additionally installs `clang mold zip` on `ubuntu-24.04`.
`build.sh` defaults the Electron-builder and npm caches to `$REPO/../.electron-builder-cache`
and `$REPO/../.npm-cache`; override with `ELECTRON_BUILDER_CACHE` / `npm_config_cache`.

This rebuild may not be byte-identical to the installed file: the installed AppImage is the
local build, and the CI build from the same commit is different (§5).

### B. Overlay this snapshot onto a cadrs checkout

The snapshot is complete for the importer, but the importer is not standalone: it needs a
cadrs checkout. Start from the branch's base `445a6deb` (or the fork tag, in which case no
overlay is needed):

```sh
# In a cadrs checkout at 445a6deb768bb3b3497c05c5ec56d8971e5d0ffc:
cp -a /path/to/cadrs_onshape_importer/sources/importer/tools/onshape/. tools/onshape/
cp -a /path/to/cadrs_onshape_importer/sources/importer/crates/cadrs_onshape/. crates/cadrs_onshape/
cp -a /path/to/cadrs_onshape_importer/sources/importer/.github/. .github/
git apply /path/to/cadrs_onshape_importer/sources/importer/patches/cadrs_core-pattern-include-seed.patch

# deterministic JS dependencies from the vendored lockfile
(cd tools/onshape/desktop && npm ci --no-audit --no-fund)

# optionally: RUSTUP_TOOLCHAIN=<pinned> is set by build.sh from rust-toolchain.toml
tools/onshape/build.sh
```

Do **not** apply `cadrs_core-onshape-branch.patch` for this overlay; its `Cargo.toml` hunk
expects `crates/cadrs_solidcraft/`, which is not vendored. The root `Cargo.lock` needs no
change for the importer overlay. If the checkout is newer than `445a6deb`, the `cadrs_core`
patch may need rebasing (the fork's base is the merge-base, not current upstream `main`).

The overlay was validated on 2026-12-15 in a temporary export of `445a6deb`: after copying
these files and applying the minimal patch, the importer paths were identical to
`d265fc30`, and `cargo metadata --offline --no-deps` resolved the workspace (29 members,
`cadrs_onshape` present, no `cadrs_solidcraft`). A full release compile was not run as part of
this snapshot.

Dependency versions are fixed by `crates/cadrs_onshape`'s workspace deps from the base
commit and by `tools/onshape/desktop/package-lock.json` (Electron 33 / electron-builder 25).
The `.github/workflows/onshape-importer-app.yml` workflow builds with
`tools/onshape/build.sh` on `ubuntu-24.04`, uploads the AppImage as an artifact, and publishes
it as a release asset when a tag `onshape-importer-v*` is pushed.

## 9. Caveats and open questions

- **Release vs local build.** The installed AppImage is the local build (`0a83e384…`), not the
  GitHub release asset (`e434d8c2…`). Both are 0.1.10 from the same tag and share the exact
  same app.asar/JS and Electron runtime; the embedded `cadrs-onshape` binary differs
  (`53b032e2…` local vs `1aa19194…` release). This is consistent with independent builds of
  the same source, but the release binary was not independently reproduced or behaviour-tested.
- **Binary reproducibility.** `target/` is build output; the packaged binary's hash matches
  the local Cargo build output and its behaviour includes the last Rust commit, but no clean
  rebuild was compared byte-for-byte. Different build environments produce different binaries.
- **The two AppImage files differ in size** (133,543,395 vs 133,903,757 bytes), so do not
  treat "the 0.1.10 AppImage" as a single known hash without saying which build.
- **AppImage contents:** the embedded `package.json` is intentionally not byte-identical to
  the source `package.json` (electron-builder strips it); all other packaged content is
  byte-identical. The asar is not reproducible across electron-builder versions in general.
- **`cadrs-onshape` version string** is workspace 0.2.9 while the app/package version is
  0.1.10; do not use the CLI version to identify the AppImage version.
- **Not a signature check.** Provenance here is hash equality and source-tree/build-output
  comparison, not a cryptographic signature or a verified release download.
- **`PUBLISH.md`** contains two absolute paths from the original machine
  (`~/...`); it was preserved verbatim as part of the upstream branch.
- **Branch head at snapshot time** was `d265fc30`; the fork's `onshape-importer-v2` and tag
  `onshape-importer-v0.1.10` were both at that commit on 2026-12-15. Future pushes could move
  the branch; the tag should stay fixed.
- **No private design data** is in this snapshot. The fixtures are synthetic; the example
  imported/repaired documents used by the extractor are kept outside the public repo.

## 10. Verification commands

```sh
# AppImage and its identity
sha256sum ~/AppImages/cadrs_onshape_importer.appimage
cmp ~/AppImages/cadrs_onshape_importer.appimage \
  "<cadrs>/tools/onshape/desktop/dist/cadrs Onshape Importer-0.1.10.AppImage"

# Compare the installed AppImage's bytes with its embedded artifacts
/appimage --appimage-offset
unsquashfs -o <offset> -d <tmp> /appimage
sha256sum <tmp>/resources/app.asar <tmp>/resources/bin/cadrs-onshape \
  <tmp>/cadrs-onshape-importer

# Compare the source tree with the snapshot
git -C <cadrs> status --porcelain          # empty
git -C <cadrs> rev-parse HEAD              # d265fc3003dd069003f3f60458df2f4539f3354a
git -C <cadrs> ls-remote fork refs/heads/onshape-importer-v2 refs/tags/onshape-importer-v0.1.10
diff -rq --exclude=node_modules --exclude=dist --exclude=bin \
  sources/importer/tools/onshape <cadrs>/tools/onshape
diff -rq sources/importer/crates/cadrs_onshape <cadrs>/crates/cadrs_onshape

# Snapshot integrity
(cd sources/importer && sha256sum -c SHA256SUMS)

# Patch applicability at the base (dry run)
git -C <cadrs> apply --check /path/to/cadrs_onshape_importer/sources/importer/patches/cadrs_core-pattern-include-seed.patch
```

Snapshot taken 2026-12-15.
