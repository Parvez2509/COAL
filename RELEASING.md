# Shipping app updates

Installed copies of Haul check for a new version 4 seconds after launch (and when the user clicks
**Updates** in the side panel). If one is found they see "Update available → Install & restart".
User data is untouched.

## One-time setup
1. Put the project on GitHub and replace `YOUR_GITHUB_USER/YOUR_REPO` in `src-tauri/tauri.conf.json`
   (`plugins.updater.endpoints`). The repo can be private only if you host `latest.json` elsewhere; the
   simplest setup is a public repo (the installer holds no secrets).
2. Add repo secrets `TAURI_SIGNING_PRIVATE_KEY` (the contents of `haul-updater.key`) and
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (empty if the key has no password).
3. Keep `haul-updater.key` private and backed up. If it is lost, already-installed apps can never be updated.
   To use your own key instead: `npx tauri signer generate -w haul-updater.key`, then paste the new
   `.pub` contents into `plugins.updater.pubkey` before building the first client installer.

## Every release
1. Raise the version in `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json` (all three, same number).
2. `git tag v0.2.0 && git push origin v0.2.0`. The workflow builds, signs and publishes the release with `latest.json`.
3. Clients pick it up on their next launch.

The very first installer you give a client must already contain this updater (version 0.1.0 built from this code).
Older builds without it need a one-time manual reinstall.
