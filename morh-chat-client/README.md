# 💻 MORH CLIENT - Build Package

## 📦 ŠTO JE OVO?

Ovo je **CLIENT** paket za MORH LAN Komunikator.
Client se instalira na **SVA korisnička računala**.

---

## ⚠️ VAŽNO - PRIJE BUILD-a!

### **MORAŠ KONFIGURIRATI SERVER IP!**

Editiraj `public/app.js` (oko linije 130):

```javascript
// STARO (ne radi u LAN-u):
const serverUrl = 'http://localhost:3000';

// NOVO (stavi IP tvog servera):
const serverUrl = 'http://192.168.1.100:3000';
```

**Kako saznati Server IP?**
- Na SERVER računalu: `ipconfig`
- Tražiš: `IPv4 Address`

---

## 🚀 KAKO BUILDATI SETUP.EXE?

### **JEDNOSTAVNO - Dvostruki klik:**

```
BUILD-INSTALLER.bat
```

Script će:
1. Prikazati trenutni serverUrl
2. Pitati te da potvrdiš
3. Buildati installer

**Ili ručno:**

```cmd
npm install
npm run build
```

---

## 📦 ŠTO ĆEŠ DOBITI?

Nakon build-a, u `dist/` folderu:

```
✓ MORH-Client-2.0.0-x64.exe              (Setup 64-bit)
✓ MORH-Client-2.0.0-ia32.exe             (Setup 32-bit)
✓ MORH-Client-2.0.0-x64-Portable.exe     (Portable 64-bit)
✓ MORH-Client-2.0.0-ia32-Portable.exe    (Portable 32-bit)
```

---

## 💿 DISTRIBUCIJA CLIENT-a

### **Način 1 - USB Stick:**
1. Kopiraj `MORH-Client-2.0.0-x64.exe` na USB
2. Nosi na svako računalo
3. Svaki korisnik instalira

### **Način 2 - Mreža:**
1. Stavi installer u shared folder
2. Korisnici pristupe i instaliraju

### **Način 3 - Email:**
1. Pošalji installer mailom
2. Korisnici downlodaju i instaliraju

---

## 👤 INSTALACIJA (Za krajnjeg korisnika)

1. **Pokreni** `MORH-Client-2.0.0-x64.exe`
2. **Instaliraj** - slijedi upute
3. **Pokreni** "MORH Client" iz Desktop shortcut-a
4. **Prijavi se:**
   - Ime i prezime
   - Odaberi čin
   - Upiši postrojbu
   - Lozinka (MORH2024 ili ADMIN999)

---

## 🎯 32-BIT ILI 64-BIT?

### **Kako provjeriti:**

```
Start → Settings → System → About
System type: "64-bit" ili "32-bit"
```

### **Savjet:**
- Većina modernih PC-a: **64-bit**
- Stariji/slabiji: **32-bit**

---

## 🔐 PRISTUPNE LOZINKE

Default lozinke:

```
ADMIN999  - Administrator (puna kontrola)
MORH2024  - Standardni korisnik
TEST123   - Test korisnik
```

Ako admin promijeni lozinke na serveru, obavijesti korisnike!

---

## 📱 FUNKCIONALNOSTI

### **Glavni chat:**
- Slanje poruka svima
- Emoji picker
- Typing indicator

### **Privatne poruke:**
- Klikni na korisnika
- Otvara se popup prozor
- Slanje datoteka (📎)

### **Grupe:**
- Pregledaj grupe (collapsible)
- Dupli klik = grupni chat
- Slanje datoteka u grupi

### **Aktivnost:**
- Real-time feed
- Tko je online/offline
- Tko je dodan u grupe

---

## ⚙️ SISTEMSKI ZAHTJEVI

- **OS:** Windows 10 ili 11 (32-bit ili 64-bit)
- **RAM:** 2 GB minimum
- **Disk:** 500 MB slobodnog prostora
- **Mreža:** LAN konekcija do servera

---

## 🔧 TROUBLESHOOTING

### **Ne mogu se spojiti:**
1. Provjeri da li je SERVER pokrenut
2. Pingiraj server: `ping 192.168.1.100`
3. Provjeri firewall

### **"Invalid password":**
1. Provjeri caps lock
2. Pitaj admina za lozinku

### **App se ne pokreće:**
1. Reinstaliraj
2. Provjeri antivirus

---

## 📞 PODRŠKA

Za tehničku podršku:
**MORH IT Odjel**

Verzija: 2.0.0
