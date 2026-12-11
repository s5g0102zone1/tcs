# Tactical Chat System (TCS) — Poslužitelj

Centralni LAN poslužitelj za **Tactical Chat System (TCS)** — sigurna razmjena poruka, operativni kanali, nadzor spojenih klijenata, taktička karta i automatski backupovi.

## Pokretanje u razvoju
```bash
npm install
npm start
```

## Headless način rada (Linux bez GUI-a)
```bash
npm run start:headless
```

## Izrada paketa
- **Windows x64 NSIS instaler (lokalna prijava):** `npm run build` -> `dist/TCS-Server-Setup-<ver>.exe`
- **Linux x64 paket (Lokalno + Samba AD / OpenLDAP):** `npm run build:linux` -> `dist/TCS-Server-Linux-<ver>-x64.tar.gz`
- **Svi Linux formati (na Linuxu):** `npm run build:linux:all` (`.AppImage`, `.deb`, `.rpm`, `.tar.gz`)
- **Objedinjeni release (oba projekta):** `powershell -File scripts/release-build.ps1 -BumpMinor -IncludeLinux`

## E2E test svježe instalacije
```bash
npm run test:e2e
```
