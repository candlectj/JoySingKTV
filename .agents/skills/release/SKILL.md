---
name: release
description: >-
  Complete a JoySing release to a new version (e.g., 0.2.0): merge feature
  branch to main, bump versions across package.json, Cargo.toml, tauri.conf.json,
  and lockfiles, run full AGENTS.md verification checks, commit, tag vX.Y.Z,
  and push after user confirmation to trigger the GitHub Actions release workflow.
---

# JoySing Release Workflow

Follow this procedure whenever development is finished and the project is ready to release a new version `X.Y.Z` (for example, `0.2.0`).

## 1. Validate Preconditions

1. Confirm the target version `X.Y.Z` is valid semver without a leading `v` (if the user didn't specify one, ask).
2. Check git status:
   ```powershell
   git status --porcelain
   ```
   The working tree must be clean before starting (unless the user explicitly asks to include uncommitted changes).
3. Verify the tag `vX.Y.Z` does not already exist:
   ```powershell
   git tag -l "vX.Y.Z"
   ```

## 2. Merge Feature Branch into `main`

1. Check the current branch (`git branch --show-current`).
2. If not on `main`:
   - Remember the feature branch name (e.g. `feat/auto-updater`).
   - Switch to `main` and update it if `origin/main` is ahead:
     ```powershell
     git fetch origin
     git checkout main
     git pull --ff-only origin main
     ```
   - Merge the feature branch into `main`:
     ```powershell
     git merge --no-ff <feature-branch>
     ```
     If there are merge conflicts, stop and resolve them with the user before continuing.

## 3. Bump Version Across All Manifests & Lockfiles

Update the version to `X.Y.Z` in all three source-of-truth files:

1. `package.json` — `"version": "X.Y.Z"`
2. `src-tauri/Cargo.toml` — `version = "X.Y.Z"` under `[package]`
3. `src-tauri/tauri.conf.json` — `"version": "X.Y.Z"`

Then refresh both lockfiles so they stay in sync:

```powershell
npm install --package-lock-only
Push-Location src-tauri; cargo update -p project-ktv; Pop-Location
```

Verify no stale version references remain in `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` (for `name = "project-ktv"`), or `src-tauri/tauri.conf.json`.

## 4. Run Full `AGENTS.md` Verification Suite

Run all frontend, i18n, and Rust checks before committing or tagging. Do not proceed if any check fails.

```powershell
npm run lint
npm run check:i18n
npm run build
Push-Location src-tauri
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
Pop-Location
```

## 5. Commit and Tag

Stage the versioned files (including `.agents/skills/` if newly added or updated) and create the release commit and annotated tag:

```powershell
git add package.json package-lock.json src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/tauri.conf.json
git commit -m "chore(release): vX.Y.Z"
git tag -a "vX.Y.Z" -m "Release vX.Y.Z"
```

## 6. Confirm and Push to `origin`

Pushing the `vX.Y.Z` tag triggers `.github/workflows/release.yml`, which currently builds the Windows NSIS Tauri bundle (macOS and Linux are commented out for now) and creates a **draft** GitHub Release.

1. Show the user the commit summary (`git log -n 2 --oneline`) and tag (`vX.Y.Z`), and **ask for explicit confirmation** before pushing.
2. Once confirmed, push `main` and the tag:
   ```powershell
   git push origin main
   git push origin "vX.Y.Z"
   ```
3. Remind the user to:
   - Monitor the **Release** workflow in GitHub Actions.
   - Review and publish the **draft** GitHub Release (`releaseDraft: true` in `.github/workflows/release.yml`) once all platform builds finish.
