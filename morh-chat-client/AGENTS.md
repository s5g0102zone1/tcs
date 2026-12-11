---
description: Automatically sync and push all saved changes in morh-chat-client and morh-chat-server to GitHub (s5g0102zone1/tcs).
---

# Auto-Push to GitHub

Every time you finish making and verifying code or configuration changes in `morh-chat-client` or `morh-chat-server`, automatically sync, commit, and push all changes (including `morh-chat-server/data/`) to `https://github.com/s5g0102zone1/tcs` (`main` branch).

Run the sync script (with `BypassSandbox: true` since it accesses `F:\morh-chat-client`, `F:\morh-chat-server`, `C:\Users\Silvio\.tcs-git-sync`, and GitHub):

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:\Users\Silvio\.tcs-git-sync\sync-to-github.ps1" -Message "<concise summary of changes>"
```

- Every time you make a code/feature/UI change in `morh-chat-client` or `morh-chat-server`, automatically increment the minor version by `+0.1` (e.g. `2.6.0` / `v2.6` -> `2.7.0` / `v2.7` -> `2.8.0` / `v2.8`) across all version locations before building and pushing:
  - `morh-chat-client/package.json` (`"version": "X.Y.0"`)
  - `morh-chat-client/public/index.html` (`Tactical Chat System vX.Y`)
  - `morh-chat-server/package.json` (`"version": "X.Y.0"`)
  - `morh-chat-server/server-ui.html` (`TCS Poslužitelj vX.Y`)
  - `morh-chat-server/server/server.js` (`TCS-Tactical-Map/X.Y`)
  - Remove older `TCS-*-Setup-*.exe` / `.blockmap` files from `dist/` before building the new version so `dist/` and `builds/` cleanly hold the latest versioned installer, and mention the new version in your final reply.
- Every time you run a client or server build (`npm run build`), ensure the built `.exe` installers from `morh-chat-client/dist/` and `morh-chat-server/dist/` are automatically collected and sorted under `builds/client/` and `builds/server/` in the GitHub repository (`sync-to-github.ps1` mirrors them via Git LFS and updates `builds/README.md`).
- Always report the resulting commit hash (or `NO_CHANGES`) briefly in your final response.
- Do not skip pushing unless the user explicitly asks not to push.
