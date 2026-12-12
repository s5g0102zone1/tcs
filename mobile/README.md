# TCS Mobile (`mobile/`) — Android & iOS

Potpuno odvojeni mobilni projekt za **Tactical Chat System (TCS)** — bez miješanja s desktop buildom (`tcs-client/`, `tcs-server/`, `builds/`).

## Struktura mape `mobile/`
- `mobile/tcs-mobile/` — izvorni kod mobilne aplikacije (`www/`, nativni Capacitor `android/` projekt, samostalni LAN pokretač `server-mobile.js` i `Pokreni-TCS-Mobile.bat`).
- `mobile/builds/android/` — gotovi instalacijski paket **`TCS-Mobile-v2.39.apk`** + `TCS-Mobile-latest.apk` + `version.json` + `SHA256SUMS.txt` (usklađeno s verzijom desktop builda, automatski kompajlirano putem GitHub Actions workflowa).
- `mobile/builds/ios/` — upute za iPhone / iPad (Safari PWA na početni zaslon ili Xcode Capacitor build).

---

## Kako koristiti na mobitelima u istoj Wi-Fi mreži s računalima

### 1. Android (preporučeno — instalacijski `.apk`)
1. Na računalu pokreni postojeći **TCS Poslužitelj** (`tcs-server`, standardno port `3000`, HTTPS/TLS).
2. Preuzmi **`TCS-Mobile-v2.39.apk`** iz `mobile/builds/android/` (ili iz **Releases → `mobile-latest`**) na jedan ili više Android telefona i instaliraj ga *(dopusti instalaciju iz nepoznatih izvora ako Android pita)*. Buduća ažuriranja pokreći jednim klikom iz **Postavke → Provjeri ažuriranje**.
3. Spoji Android telefone na **isti Wi-Fi** na kojem je računalo s TCS Poslužiteljem.
4. Otvori **TCS Mobile**, u polje **Poslužitelj** upiši IP adresu računala (npr. `192.168.100.24:3000` — pamti se automatski nakon prve prijave), provjeri zeleni status `● Poslužitelj dostupan`, upiši svoje podatke i klikni **PRIJAVA**.
5. Svi Android uređaji, iPhone uređaji i Windows/Linux desktop računala rade zajedno u **istoj mreži, istim kanalima, na istoj Taktičkoj karti RH i s istim NATO izvješćima**.

### 2. iPhone / iPad (iOS) ili Android bez instalacije APK-a (Wi-Fi PWA)
1. Na računalu pokreni **TCS Poslužitelj** (`port 3000`) i dvoklikni **`F:\tcs-mobile\Pokreni-TCS-Mobile.bat`**.
2. Spoji iPhone / Android na isti Wi-Fi i u Safariju (iOS) ili Chromeu (Android) otvori prikazanu adresu:
   - `http://<IP-RACUNALA>:3005` *(trenutni pristup bez certifikata)*
   - `https://<IP-RACUNALA>:3006` *(PWA instalacija na početni zaslon + GPS → MGRS)*
3. Na iPhoneu u Safariju klikni **Dijeli (□↑) → Dodaj na početni zaslon** (*Add to Home Screen*) — aplikacija dobiva TCS ikonu i otvara se preko cijelog ekrana.

---

## Sigurnost i zaštita u mobilnoj verziji
- **Privatna LAN TLS izolacija (`MainActivity.java`):** Android APK prihvaća samopotpisani TLS certifikat **isključivo za privatne RFC1918 LAN i lokalne adrese** (`10.x.x.x`, `172.16–31.x.x`, `192.168.x.x`, `localhost`, `*.local`). Sve javne internetske adrese ostaju strogo provjerene.
- **Zabrana cloud backupa (`android:allowBackup="false"`):** Android nikad ne šalje lokalne TCS podatke ili predmemoriju na Google Drive.
- **Serverska izolacija DM-ova i PIN kanala:** ista zaštita na razini poslužitelja kao za desktop klijente.
- **Bez oblaka i bez API ključeva:** radi 100% unutar zatvorene lokalne Wi-Fi / LAN mreže.
