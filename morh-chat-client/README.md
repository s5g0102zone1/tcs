# Tactical Chat System (TCS) — Klijent

Klijentska desktop aplikacija za **Tactical Chat System (TCS)** — zatvoreni LAN komunikacijski sustav za sigurnu taktičku koordinaciju, operativne kanale, privatne poruke, razmjenu datoteka, zapovijedi, SITREP izvješća i taktičku kartu.

## Pokretanje u razvoju
```bash
npm install
npm start
```

## Izrada paketa
- **Windows x64 NSIS instaler:** `npm run build` -> `dist/TCS-Klijent-Setup-<ver>.exe`
- **Linux x64 prijenosni paket:** `npm run build:linux` -> `dist/TCS-Klijent-Linux-<ver>-x64.tar.gz`
- **Svi Linux formati (na Linuxu):** `npm run build:linux:all` (`.AppImage`, `.deb`, `.rpm`, `.tar.gz`)

## Zadane lokalne lozinke (Windows poslužitelj)
- `ADMIN2026` — Administrator
- `ZAPOVJEDNIK2026` — Zapovjednik
- `TCS2026` — Operater
