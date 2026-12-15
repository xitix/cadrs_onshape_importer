# cadrs_core patches for the Onshape importer branch

The importer at `d265fc30` is a fork of `rvdende/cadrs` that is based on upstream
`445a6deb768bb3b3497c05c5ec56d8971e5d0ffc` (the merge-base of `main` and
`onshape-importer-v2`). It changes `cadrs_core` in a few places. Both patches below are
`git diff` output relative to that base and were dry-run against the base versions of the
files with `git apply --check`; they are plain unified diffs with `a/` / `b/` paths relative
to the cadrs checkout root.

| Patch | Files | Needed to build the importer? |
| --- | --- | --- |
| `cadrs_core-pattern-include-seed.patch` | `crates/cadrs_core/src/pattern.rs`, `crates/cadrs_core/src/rebuild/kernel_ops/pattern.rs` | **Yes.** Adds `PatternFeature.include_seed` and makes a Part `Remove` pattern cut its seed parts as well (Onshape counts the seed among the pattern instances). `crates/cadrs_onshape` sets that field. |
| `cadrs_core-onshape-branch.patch` | The two files above plus `crates/cadrs_core/Cargo.toml` and `crates/cadrs_core/tests/reference_parts.rs` | No. Reference copy of the whole branch diff for `crates/cadrs_core`. |

## What the extra hunks in the full patch are

The full patch additionally contains:

- `crates/cadrs_core/Cargo.toml`: a dev-dependency on `../cadrs_solidcraft`, because the
  branch moved SolidCraft recipe tests into the new `cadrs_solidcraft` crate.
- `crates/cadrs_core/tests/reference_parts.rs`: removes the in-crate recipe translator/oracle
  and calls `cadrs_solidcraft` instead.

Those are **not** needed by `cargo build -p cadrs_onshape` or by the desktop AppImage, and
this snapshot deliberately does not vendor `crates/cadrs_solidcraft` (see
`docs/SOURCES.md`). Do not apply the full patch unless you also add SolidCraft: applying
only its `Cargo.toml` hunk makes Cargo look for a missing path dependency. Use the minimal
patch for an overlay build.

A related branch change outside `crates/cadrs_core` is the new SolidCraft dependency in the
root `Cargo.lock` (`cadrs` / `cadrs_solidcraft` entries). It is not needed for the importer
overlay either and is not included here.

## Apply

From the root of a cadrs checkout at `445a6deb` (or any tree matching it):

```sh
git apply sources/importer/patches/cadrs_core-pattern-include-seed.patch
```

`cadrs_core-onshape-branch.patch` is for reading and for rebuilding the whole fork; it also
requires `crates/cadrs_solidcraft` to exist for the test target to compile.
