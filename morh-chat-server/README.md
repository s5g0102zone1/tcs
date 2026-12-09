# 🖥️ MORH SERVER - Build Package

## 📦 ŠTO JE OVO?

Ovo je **SERVER** paket za MORH LAN Komunikator.
Server se instalira na **JEDNO** računalo u LAN mreži.

---

## 🚀 KAKO BUILDATI SETUP.EXE?

### **JEDNOSTAVNO - Dvostruki klik:**

```
BUILD-INSTALLER.bat
```

**Ili ručno:**

```cmd
npm install
npm run build
```

---

## 📦 ŠTO ĆEŠ DOBITI?

Nakon build-a, u `dist/` folderu:

```
✓ MORH-Server-2.0.0-x64.exe              (Setup 64-bit)
✓ MORH-Server-2.0.0-ia32.exe             (Setup 32-bit)
✓ MORH-Server-2.0.0-x64-Portable.exe     (Portable 64-bit)
✓ MORH-Server-2.0.0-ia32-Portable.exe    (Portable 32-bit)
```

---

## 💿 INSTALACIJA SERVER-a

1. **Kopiraj** `MORH-Server-2.0.0-x64.exe` na server računalo
2. **Pokreni** installer
3. **Instaliraj** - slijedi upute
4. **Pokreni** "MORH Server" iz Desktop shortcut-a

---

## 🌐 NAKON POKRETANJA

Server će se pokrenuti i prikazati UI sa logom.

**Zapiši IP adresu servera:**

```cmd
# Otvori Command Prompt
ipconfig

# Tražiš:
IPv4 Address. . . . . . . . . . . : 192.168.1.XXX
```

Ova IP adresa treba CLIENT-ima za spajanje!

---

## 🔧 KONFIGURACIJA

### **Promjena lozinki:**

Editiraj `server/server.js` **PRIJE build-a**:

```javascript
const accessCodes = new Map([
  ['TVOJA_ADMIN_LOZINKA', { level: 'admin', name: 'Administrator' }],
  ['TVOJA_USER_LOZINKA', { level: 'user', name: 'Korisnik' }]
]);
```

### **Promjena porta:**

Editiraj `server/server.js`:

```javascript
const PORT = 3000; // Promijeni u željeni port
```

---

## 🛡️ FIREWALL

Ako server nije dostupan iz mreže, omogući port:

```cmd
# Kao Administrator
netsh advfirewall firewall add rule name="MORH Server" dir=in action=allow protocol=TCP localport=3000
```

---

## 📊 SERVER UI

Kada pokreneš, vidiš:

```
╔════════════════════════════════════════╗
║      🛡️ MORH SERVER                   ║
║   Secure Communications Platform       ║
╠════════════════════════════════════════╣
║ ● SERVER OPERATIVAN                    ║
║   Port: 3000  |  Protokol: WebSocket  ║
╠════════════════════════════════════════╣
║ [LOG]                                  ║
║ [12:34:56] Server pokrenut             ║
║ [12:34:57] Slušam na portu 3000        ║
║ [12:35:00] Novi klijent: 192.168.1.10  ║
╚════════════════════════════════════════╝
```

---

## ⚙️ SISTEMSKI ZAHTJEVI

- **OS:** Windows 10 ili 11 (32-bit ili 64-bit)
- **RAM:** 2 GB minimum
- **Disk:** 500 MB slobodnog prostora
- **Mreža:** LAN konekcija

---

## 📞 PODRŠKA

Za tehničku podršku:
**MORH IT Odjel**

Verzija: 2.0.0
