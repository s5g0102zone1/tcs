---
description: Automatically sync and push all saved changes in tcs-client and tcs-server to GitHub (s5g0102zone1/tcs).
---

# Auto-Push to GitHub

Every time you finish making and verifying code or configuration changes in `tcs-client` or `tcs-server`, automatically sync, commit, and push all changes (including `tcs-server/data/`) to `https://github.com/s5g0102zone1/tcs` (`main` branch).

Run the sync script (with `BypassSandbox: true` since it accesses `F:\tcs-client`, `F:\tcs-server`, `C:\Users\Silvio\.tcs-git-sync`, and GitHub):

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:\Users\Silvio\.tcs-git-sync\sync-to-github.ps1" -Message "<concise summary of changes>"
```

- Every time you make a code/feature/UI change in `tcs-client` or `tcs-server`, automatically increment the minor version by `+0.1` (e.g. `2.25.0` / `v2.25` -> `2.26.0` / `v2.26`) across all version locations before building and pushing:
  - `tcs-client/package.json` (`"version": "X.Y.0"`)
  - `tcs-client/public/index.html` (`Tactical Chat System vX.Y`)
  - `tcs-server/package.json` (`"version": "X.Y.0"`)
  - `tcs-server/server-ui.html` (`TCS Poslužitelj vX.Y`)
  - `tcs-server/server/server.js` (`TCS-Tactical-Map/X.Y`)
  - Remove older `TCS-*-Setup-*.exe` / `.blockmap` files from `dist/` before building the new version so `dist/` and `builds/` cleanly hold the latest versioned installer, and mention the new version in your final reply.
- Every time you run a client or server build (`npm run build` / `npm run build:linux`), ensure the built Windows `.exe` installers and Linux `.tar.gz` packages from `tcs-client/dist/` and `tcs-server/dist/` are automatically collected and sorted under `builds/client/`, `builds/server/`, `builds/linux/client/`, and `builds/linux/server/` in the GitHub repository (`sync-to-github.ps1` mirrors them via Git LFS and updates `builds/README.md`).
- Always report the resulting commit hash (or `NO_CHANGES`) briefly in your final response.
- Do not skip pushing unless the user explicitly asks not to push.
