# Tactical Chat System (TCS) — Linux izdanje (Samba AD & OpenLDAP)

Ovaj paket donosi punu Linux podršku za **TCS Klijent** i **TCS Poslužitelj**, uključujući ugrađenu podršku za **Lokalnu prijavu**, **Samba AD DC / Windows Active Directory** i **OpenLDAP / POSIX LDAP**.

## 1. Brza instalacija (`.tar.gz` — radi na svim Linux distribucijama)

### Poslužitelj (Desktop GUI)
```bash
sudo bash scripts/linux/install-tcs-server.sh TCS-Server-Linux-2.23.0-x64.tar.gz
```
Skripta instalira aplikaciju u `/opt/tcs-server`, postavlja `/etc/tcs-server/login.env` i otvara TCP port `3000` u `ufw` ili `firewalld`.

### Klijent (Desktop GUI)
```bash
sudo bash scripts/linux/install-tcs-client.sh TCS-Klijent-Linux-2.23.0-x64.tar.gz
```

## 2. Nativni `.deb`, `.rpm` i `.AppImage` paketi
Na Linux stroju (ili automatski putem GitHub Actions workflowa `.github/workflows/build-linux.yml`):
```bash
cd morh-chat-client && npm ci && npm run build:linux:all
cd ../morh-chat-server && npm ci && npm run build:linux:all
```

## 3. Headless Linux Poslužitelj (bez monitora / GUI-a, putem `systemd`)
Poslužitelj se može pokrenuti izravno pod Node.js-om (bez Electrona):
```bash
sudo mkdir -p /opt/tcs-server-headless /etc/tcs-server /var/lib/tcs-server
sudo cp -r server package.json package-lock.json /opt/tcs-server-headless/
cd /opt/tcs-server-headless && sudo npm ci --omit=dev
sudo cp login.env.example /etc/tcs-server/login.env
sudo chmod 600 /etc/tcs-server/login.env
sudo cp scripts/linux/tcs-server.service /etc/systemd/system/tcs-server.service
sudo systemctl daemon-reload
sudo systemctl enable --now tcs-server
```

## 4. Podešavanje Samba AD / OpenLDAP autentikacije
- **Iz grafičkog sučelja poslužitelja:** kliknite gumb **„LDAP / Samba”** u gornjoj traci, odaberite `LDAP / Samba AD`, odaberite tip direktorija (`Samba AD DC` ili `OpenLDAP`), upišite podatke, kliknite **„Testiraj LDAP / Samba vezu”**, a zatim **„Spremi i primijeni”** (promjene vrijede odmah bez restarta!).
- **Ručno u `/etc/tcs-server/login.env` (za headless server):**
  - `AUTH_MODE=ldap`
  - `AD_DIRECTORY_TYPE=samba` (ili `openldap`)
  - `AD_LDAP_URL=ldaps://192.168.100.10:636`
  - `AD_BASE_DN=DC=morh,DC=lan`
  - `AD_DOMAIN=morh.lan`
  - `AD_BIND_DN=CN=tcc-bind,CN=Users,DC=morh,DC=lan`
  - `AD_BIND_PASSWORD=<lozinka>`
  - `AD_GROUP_ADMIN=CN=TCC-Admins`
  - `AD_GROUP_COMMANDER=CN=TCC-Commanders`
  - `AD_GROUP_OPERATOR=CN=TCC-Operators`
