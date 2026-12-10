---
description: Automatically sync and push all saved changes in morh-chat-client and morh-chat-server to GitHub (s5g0102zone1/tcs).
---

# Auto-Push to GitHub

Every time you finish making and verifying code or configuration changes in `morh-chat-client` or `morh-chat-server`, automatically sync, commit, and push all changes (including `morh-chat-server/data/`) to `https://github.com/s5g0102zone1/tcs` (`main` branch).

Run the sync script (with `BypassSandbox: true` since it accesses `C:\Users\Silvio\Desktop\morh-chat-server`, `C:\Users\Silvio\.tcs-git-sync`, and GitHub):

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:\Users\Silvio\.tcs-git-sync\sync-to-github.ps1" -Message "<concise summary of changes>"
```

- Every time you run a client or server build (`npm run build`), ensure the built `.exe` installers from `morh-chat-client/dist/` and `morh-chat-server/dist/` are automatically collected and sorted under `builds/client/` and `builds/server/` in the GitHub repository (`sync-to-github.ps1` mirrors them via Git LFS and updates `builds/README.md`).
- Always report the resulting commit hash (or `NO_CHANGES`) briefly in your final response.
- Do not skip pushing unless the user explicitly asks not to push.
