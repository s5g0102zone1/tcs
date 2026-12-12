# TCS Mobile — iOS (iPhone / iPad)

Budući da Apple ne dopušta izravnu instalaciju `.ipa` datoteka bez Mac računala i Apple Developer / Enterprise licence, **TCS Mobile** na iOS uređajima radi na dva načina:

## 1. Preporučeno (odmah radi bez App Storea i bez Maca) — iOS Standalone PWA
1. Na računalu pokreni **TCS Poslužitelj** (`port 3000`) i **`Pokreni-TCS-Mobile.bat`** (iz `mobile/tcs-mobile/`).
2. Spoji iPhone / iPad na **isti Wi-Fi**.
3. Otvori **Safari** i upiši `https://<IP-RACUNALA>:3006` (ili `http://<IP-RACUNALA>:3005`).
4. Dodirni ikonu **Dijeli (□↑)** → **Dodaj na početni zaslon** (*Add to Home Screen*).
5. Na zaslonu dobivaš našu **TCS Mobile** ikonu koja se otvara preko cijelog ekrana (`standalone`), podržava iPhone notch / Dynamic Island (`viewport-fit=cover`), tamnu/svijetlu temu, chat, privatne DM-ove, 5 NATO izvješća i Taktičku kartu RH.

## 2. Opcija za Mac + Xcode (nativni `.ipa`)
Ako imaš Mac s Xcodeom i Apple Developer računom, iz mape `mobile/tcs-mobile/`:
```bash
npm install
npm install @capacitor/ios@6
npx cap add ios
npx cap sync ios
npx cap open ios
```
