/* Tactical Chat System (TCS) — Live Bilingual Engine (HR / EN)
 * Supports instant zero-restart switching between Croatian (hr) and English (en),
 * preserving user-authored content (messages, custom channel/group names, unit names).
 */
(function (global) {
    "use strict";

    const STORAGE_KEY = "tcsLanguage";

    const DICT = {
        hr: {
            // Login
            "login.kicker": "OPERATIVNI SUSTAV • KLIJENT",
            "login.heroDesc": "Zatvoreni LAN komunikacijski sustav za sigurnu taktičku koordinaciju, operativne kanale, privatne poruke i razmjenu datoteka u stvarnom vremenu.",
            "login.lanBadge": "ZATVORENA LAN MREŽA • AES-256",
            "login.stepBadge": "TCS • AUTORIZACIJA PRISTUPA",
            "login.heading": "Prijava u TACTICAL CHAT SYSTEM",
            "login.subtitle": "Unesite službene podatke i pristupnu šifru za spajanje na poslužitelj.",
            "login.namePh": "Ime i prezime (npr. Ivan Horvat)",
            "login.rankPlaceholder": "Odaberi čin ili dužnost...",
            "login.unitPh": "Postrojba / Ustrojstvena jedinica",
            "login.passPh": "Pristupna lozinka",
            "login.serverPh": "Poslužitelj (npr. 192.168.100.18:3000 ili localhost:3000)",
            "login.remember": "Zapamti podatke",
            "login.submit": "PRIJAVA",
            "login.connected": "✓ POVEZANO",
            "login.errMissing": "Unesite ime i prezime, čin, postrojbu i lozinku.",
            "login.dockLabel": "TACTICAL CHAT SYSTEM • Prijava",

            // Ranks (display text while preserving option value)
            "rank.Vojnik": "Vojnik",
            "rank.Pozornik": "Pozornik",
            "rank.Razvodnik": "Razvodnik",
            "rank.Desetnik": "Desetnik",
            "rank.Narednik": "Narednik",
            "rank.Nadnarednik": "Nadnarednik",
            "rank.Stožerni narednik": "Stožerni narednik",
            "rank.Časnički namjesnik": "Časnički namjesnik",
            "rank.Poručnik": "Poručnik",
            "rank.Natporučnik": "Natporučnik",
            "rank.Satnik": "Satnik",
            "rank.Bojnik": "Bojnik",
            "rank.Pukovnik": "Pukovnik",
            "rank.Brigadir": "Brigadir",
            "rank.Brigadni general": "Brigadni general",
            "rank.General bojnik": "General bojnik",
            "rank.General pukovnik": "General pukovnik",
            "rank.General zbora": "General zbora",
            "rank.Službenik": "Državni službenik / Namještenik",

            // Roles
            "role.admin": "ADMINISTRATOR",
            "role.commander": "ZAPOVJEDNIK",
            "role.operator": "OPERATER",

            // Sidebar & Rail
            "nav.allChannels": "SVI KANALI",
            "nav.group": "Grupa",
            "nav.channel": "Kanal",
            "nav.channelHint": "1 klik na Glavni kanal za pregled • Dvoklik na ostale kanale za ulazak",
            "nav.searchPh": "Pretraži kanale i poruke...",
            "nav.mainChannel": "Glavni operativni kanal",
            "nav.ungrouped": "OSTALI KANALI",
            "nav.emptyGroup": "Nema kanala u grupi",

            // Chat header & composer
            "chat.closeDm": "Zatvori razgovor",
            "chat.leaveCh": "Izađi iz kanala",
            "chat.mainChBtn": "Glavni kanal",
            "chat.backToChBtn": "← Natrag na kanal",
            "chat.searchMsgPh": "Pretraži poruke...",
            "chat.clear": "Očisti",
            "chat.today": "Danas",
            "chat.msgPh": "Upiši operativnu poruku u TACTICAL CHAT SYSTEM...",
            "chat.send": "POŠALJI",
            "chat.notInChannelTitle": "NISTE U KANALU • TACTICAL CHAT SYSTEM",
            "chat.notInChannelSub": "Dvokliknite kanal na lijevoj strani za ulazak i pregled razgovora.",
            "chat.notInChannelPill": "TCS • NISTE U KANALU — DVOKLIKNITE KANAL LIJEVO",
            "chat.activeChannelPill": "TCS • AKTIVNI KANAL:",
            "chat.typingOne": "{name} piše...",
            "chat.typingMany": "{names} pišu...",

            // Roster
            "roster.title": "KORISNICI U MREŽI",
            "roster.hint": "Dvoklik na korisnika za privatni razgovor • Desni klik na sebe za profil",
            "roster.inChannel": "U kanalu",
            "roster.notInChannel": "Nije u kanalu",
            "roster.online": "Online",
            "roster.you": "(vi)",

            // Orders
            "orders.title": "ZAPOVIJEDI I HITNE OBAVIJESTI (ACK)",
            "orders.sub": "Službene obavijesti s evidencijom potvrde primitka po operaterima",
            "orders.titlePh": "Naslov zapovijedi / obavijesti...",
            "orders.textPh": "Tekst zapovijedi ili upute za sve stanice...",
            "orders.publish": "Objavi zapovijed",
            "orders.targetAll": "Upućeno: Svi operateri",
            "orders.ackDone": "Upoznat/a sam",
            "orders.ackPrompt": "Označi da si upoznat/a",

            // Board & SITREP
            "board.title": "OPERATIVNA PLOČA, ZADAĆE I SITREP",
            "board.sub": "Operativne zadaće te zaštićena SITREP izvješća vidljiva isključivo odabranim primateljima",
            "board.newSitrep": "Novi SITREP",
            "board.tabTasks": "Zadaće",
            "board.tabSitreps": "SITREP izvješća",
            "board.taskTitlePh": "Nova operativna zadaća ili bilješka...",
            "board.taskAssigneePh": "Nositelj / postrojba (opcionalno)",
            "board.add": "+ Dodaj",
            "board.privacyBanner": "Prikazuju se isključivo SITREP izvješća koja ste vi poslali ili koja su izravno upućena vama, vašem aktivnom kanalu ili zapovjednom lancu (ZAP/ADM). Ostali korisnici ih ne vide.",

            // Map & Popout
            "map.title": "TAKTIČKA KARTA RH",
            "map.sub": "Satelitska i topografska karta s hrvatskim nazivima (Google Maps) • NATO MGRS/UTM grid (33T/34T) • zoom do Z20",
            "map.popoutSub": "Izdvojeni prozor za glavnog administratora • Google Maps (HR) • NATO MGRS/UTM grid (33T/34T) • F11 puni zaslon",
            "map.liveSync": "SINKRONIZIRANO UŽIVO",
            "map.hybrid": "Hibrid",
            "map.satellite": "Satelit",
            "map.streets": "Karta",
            "map.terrain": "Teren",
            "map.cacheRegion": "Cache regiju",
            "map.undo": "Poništi",
            "map.openWindow": "Otvori u prozoru",
            "map.popoutOverlay": "Izdvoji kartu (Pop-out)",
            "map.toChat": "U chat",
            "map.clear": "Očisti",
            "map.select": "Odabir",
            "map.unit": "Jedinica",
            "map.arrow": "Smjer",
            "map.line": "Linija",
            "map.zone": "Zona",
            "map.circle": "Domet",
            "map.label": "Bilješka",
            "map.measure": "Mjeri",
            "map.finish": "Završi",
            "map.blue": "Plavi",
            "map.red": "Crveni",
            "map.green": "Zeleni",
            "map.yellow": "Žuti",
            "map.dashed": "Isprek.",
            "map.followView": "Prati pogled",
            "map.hideSidebar": "Sakrij bočni",
            "map.showSidebar": "Prikaži bočni",
            "map.cleanMode": "Samo karta",
            "map.fullscreen": "Puni zaslon",
            "map.exitClean": "↩ Prikaži kontrole (Esc)",
            "map.theme": "Tema",
            "map.milSites": "Vojne lok.",
            "map.counties": "Županije",

            // Files, Log, Network
            "files.title": "RAZMJENJENE DATOTEKE",
            "files.sub": "Pregled svih datoteka razmijenjenih u kanalima i privatnim razgovorima",
            "log.title": "TCS ZAPISNIK AKTIVNOSTI",
            "log.sub": "Kronološki pregled prijava, ulazaka u kanale i operativnih radnji",
            "net.title": "STATUS MREŽE, BACKUP I IZVOZ",
            "net.sub": "Dijagnostika poslužitelja, sigurnosne kopije i preuzimanje zapisa",

            // Settings
            "settings.badge": "TACTICAL CHAT SYSTEM • POSTAVKE",
            "settings.title": "Postavke klijenta",
            "settings.secDisplay": "PRIKAZ I PORUKE",
            "settings.secAudioTheme": "ZVUK, TEMA I JEZIK",
            "settings.timestamps": "Vremenske oznake",
            "settings.timestampsSub": "Prikaži vrijeme uz svaku poruku",
            "settings.compact": "Kompaktni prikaz",
            "settings.compactSub": "Manji razmak između poruka",
            "settings.autoscroll": "Automatsko pomicanje",
            "settings.autoscrollSub": "Prati najnovije poruke",
            "settings.receipts": "Potvrda čitanja",
            "settings.receiptsSub": "Prikaži oznaku isporuke",
            "settings.sound": "Zvučni signal",
            "settings.soundSub": "Obavijest pri novoj poruci",
            "settings.darkTheme": "Tamna tema",
            "settings.darkThemeSub": "Tamni način rada aplikacije",
            "settings.animations": "Animacije sučelja",
            "settings.animationsSub": "Glatki prijelazi, efekti i indikator tipkanja",
            "settings.language": "Jezik sučelja",
            "settings.languageSub": "Hrvatski ili engleski prikaz aplikacije",
            "settings.reset": "Vrati zadano",
            "settings.save": "Spremi postavke",
            "common.cancel": "Odustani",
            "common.ok": "U redu",
            "common.save": "Spremi",
            "common.delete": "Obriši"
        },
        en: {
            // Login
            "login.kicker": "OPERATIONAL SYSTEM • CLIENT",
            "login.heroDesc": "Closed LAN communications system for secure tactical coordination, operational channels, private messaging, and real-time file exchange.",
            "login.lanBadge": "CLOSED LAN NETWORK • AES-256",
            "login.stepBadge": "TCS • ACCESS AUTHORIZATION",
            "login.heading": "Sign in to TACTICAL CHAT SYSTEM",
            "login.subtitle": "Enter your official credentials and access password to connect to the server.",
            "login.namePh": "Full name (e.g. John Smith)",
            "login.rankPlaceholder": "Select rank or duty...",
            "login.unitPh": "Unit / Organizational detachment",
            "login.passPh": "Access password",
            "login.serverPh": "Server address (e.g. 192.168.100.18:3000 or localhost:3000)",
            "login.remember": "Remember details",
            "login.submit": "SIGN IN",
            "login.connected": "✓ CONNECTED",
            "login.errMissing": "Please enter full name, rank, unit, and password.",
            "login.dockLabel": "TACTICAL CHAT SYSTEM • Sign in",

            // Ranks (NATO / English equivalents)
            "rank.Vojnik": "Private (OR-1)",
            "rank.Pozornik": "Private First Class (OR-2)",
            "rank.Razvodnik": "Lance Corporal (OR-3)",
            "rank.Desetnik": "Corporal (OR-4)",
            "rank.Narednik": "Sergeant (OR-5)",
            "rank.Nadnarednik": "Staff Sergeant (OR-6)",
            "rank.Stožerni narednik": "Sergeant First Class (OR-7)",
            "rank.Časnički namjesnik": "Sergeant Major (OR-9)",
            "rank.Poručnik": "Second Lieutenant (OF-1)",
            "rank.Natporučnik": "First Lieutenant (OF-1)",
            "rank.Satnik": "Captain (OF-2)",
            "rank.Bojnik": "Major (OF-3)",
            "rank.Pukovnik": "Lieutenant Colonel (OF-4)",
            "rank.Brigadir": "Colonel (OF-5)",
            "rank.Brigadni general": "Brigadier General (OF-6)",
            "rank.General bojnik": "Major General (OF-7)",
            "rank.General pukovnik": "Lieutenant General (OF-8)",
            "rank.General zbora": "General (OF-9)",
            "rank.Službenik": "Civilian Staff / Official",

            // Roles
            "role.admin": "ADMINISTRATOR",
            "role.commander": "COMMANDER",
            "role.operator": "OPERATOR",

            // Sidebar & Rail
            "nav.allChannels": "ALL CHANNELS",
            "nav.group": "Group",
            "nav.channel": "Channel",
            "nav.channelHint": "1 click on Main channel to preview • Double-click other channels to join",
            "nav.searchPh": "Search channels and messages...",
            "nav.mainChannel": "Main Operational Channel",
            "nav.ungrouped": "OTHER CHANNELS",
            "nav.emptyGroup": "No channels in group",

            // Chat header & composer
            "chat.closeDm": "Close chat",
            "chat.leaveCh": "Leave channel",
            "chat.mainChBtn": "Main channel",
            "chat.backToChBtn": "← Back to channel",
            "chat.searchMsgPh": "Search messages...",
            "chat.clear": "Clear",
            "chat.today": "Today",
            "chat.msgPh": "Type an operational message in TACTICAL CHAT SYSTEM...",
            "chat.send": "SEND",
            "chat.notInChannelTitle": "NOT IN A CHANNEL • TACTICAL CHAT SYSTEM",
            "chat.notInChannelSub": "Double-click a channel on the left to join and view messages.",
            "chat.notInChannelPill": "TCS • NOT IN A CHANNEL — DOUBLE-CLICK A CHANNEL ON THE LEFT",
            "chat.activeChannelPill": "TCS • ACTIVE CHANNEL:",
            "chat.typingOne": "{name} is typing...",
            "chat.typingMany": "{names} are typing...",

            // Roster
            "roster.title": "ONLINE USERS",
            "roster.hint": "Double-click a user for private chat • Right-click yourself for profile",
            "roster.inChannel": "In channel",
            "roster.notInChannel": "Not in channel",
            "roster.online": "Online",
            "roster.you": "(you)",

            // Orders
            "orders.title": "ORDERS & URGENT ALERTS (ACK)",
            "orders.sub": "Official notices with per-operator receipt acknowledgement tracking",
            "orders.titlePh": "Order / alert title...",
            "orders.textPh": "Order text or instructions for all stations...",
            "orders.publish": "Publish order",
            "orders.targetAll": "Directed to: All operators",
            "orders.ackDone": "Acknowledged",
            "orders.ackPrompt": "Mark as acknowledged",

            // Board & SITREP
            "board.title": "OPERATIONAL BOARD, TASKS & SITREP",
            "board.sub": "Operational tasks and restricted SITREP reports visible only to selected recipients",
            "board.newSitrep": "New SITREP",
            "board.tabTasks": "Tasks",
            "board.tabSitreps": "SITREP Reports",
            "board.taskTitlePh": "New operational task or note...",
            "board.taskAssigneePh": "Assignee / unit (optional)",
            "board.add": "+ Add",
            "board.privacyBanner": "Only SITREP reports sent by you or addressed directly to you, your active channel, or command chain (CMD/ADM) are displayed. Other users cannot see them.",

            // Map & Popout
            "map.title": "TACTICAL MAP (CROATIA)",
            "map.sub": "Satellite & topographic map (Google Maps) • NATO MGRS/UTM grid (33T/34T) • zoom up to Z20",
            "map.popoutSub": "Detached administrator window • Google Maps • NATO MGRS/UTM grid (33T/34T) • F11 fullscreen",
            "map.liveSync": "LIVE SYNCED",
            "map.hybrid": "Hybrid",
            "map.satellite": "Satellite",
            "map.streets": "Map",
            "map.terrain": "Terrain",
            "map.cacheRegion": "Cache region",
            "map.undo": "Undo",
            "map.openWindow": "Open in window",
            "map.popoutOverlay": "Detach map (Pop-out)",
            "map.toChat": "To chat",
            "map.clear": "Clear",
            "map.select": "Select",
            "map.unit": "Unit",
            "map.arrow": "Direction",
            "map.line": "Line",
            "map.zone": "Zone",
            "map.circle": "Range",
            "map.label": "Label",
            "map.measure": "Measure",
            "map.finish": "Finish",
            "map.blue": "Blue",
            "map.red": "Red",
            "map.green": "Green",
            "map.yellow": "Yellow",
            "map.dashed": "Dashed",
            "map.followView": "Follow view",
            "map.hideSidebar": "Hide sidebar",
            "map.showSidebar": "Show sidebar",
            "map.cleanMode": "Map only",
            "map.fullscreen": "Fullscreen",
            "map.exitClean": "↩ Show controls (Esc)",
            "map.theme": "Theme",
            "map.milSites": "Mil. sites",
            "map.counties": "Counties",

            // Files, Log, Network
            "files.title": "SHARED FILES",
            "files.sub": "Overview of all files exchanged in channels and direct messages",
            "log.title": "TCS ACTIVITY LOG",
            "log.sub": "Chronological record of logins, channel entries, and operational actions",
            "net.title": "NETWORK STATUS, BACKUP & EXPORT",
            "net.sub": "Server diagnostics, safety backups, and log export",

            // Settings
            "settings.badge": "TACTICAL CHAT SYSTEM • SETTINGS",
            "settings.title": "Client Settings",
            "settings.secDisplay": "DISPLAY & MESSAGES",
            "settings.secAudioTheme": "AUDIO, THEME & LANGUAGE",
            "settings.timestamps": "Timestamps",
            "settings.timestampsSub": "Show time next to every message",
            "settings.compact": "Compact view",
            "settings.compactSub": "Tighter spacing between messages",
            "settings.autoscroll": "Auto-scroll",
            "settings.autoscrollSub": "Follow latest messages",
            "settings.receipts": "Read receipts",
            "settings.receiptsSub": "Show delivery indicator",
            "settings.sound": "Sound alert",
            "settings.soundSub": "Notification on new message",
            "settings.darkTheme": "Dark theme",
            "settings.darkThemeSub": "Dark mode interface",
            "settings.animations": "UI animations",
            "settings.animationsSub": "Smooth transitions, effects, and typing indicator",
            "settings.language": "Interface language",
            "settings.languageSub": "Croatian or English application UI",
            "settings.reset": "Reset defaults",
            "settings.save": "Save settings",
            "common.cancel": "Cancel",
            "common.ok": "OK",
            "common.save": "Save",
            "common.delete": "Delete"
        }
    };

    // Exact phrase dictionary for dynamic modals, map inspector, alerts & subviews when EN is active
    const DYNAMIC_HR_TO_EN = new Map([
        ["Glavni operativni kanal", "Main Operational Channel"],
        ["GLAVNI OPERATIVNI KANAL", "MAIN OPERATIONAL CHANNEL"],
        ["Glavni kanal", "Main channel"],
        ["← Natrag na kanal", "← Back to channel"],
        ["Očisti", "Clear"],
        ["Danas", "Today"],
        ["Nije u kanalu", "Not in channel"],
        ["U kanalu", "In channel"],
        ["Čin ↓", "Rank ↓"],
        ["Ime ↓", "Name ↓"],
        ["Odustani", "Cancel"],
        ["U redu", "OK"],
        ["Spremi", "Save"],
        ["Kopiraj", "Copy"],
        ["Obriši", "Delete"],
        ["Potvrdi", "Confirm"],
        ["Zatvori", "Close"],
        ["Smanji", "Minimize"],
        ["Povećaj", "Maximize"],
        ["Obavijest", "Notice"],
        ["Potvrda", "Confirmation"],
        ["Greška", "Error"],
        ["Kanal", "Channel"],
        ["Grupa", "Group"],
        ["Novi kanal", "New Channel"],
        ["Uredi kanal", "Edit Channel"],
        ["Nova grupa kanala", "New Channel Group"],
        ["Uredi grupu kanala", "Edit Channel Group"],
        ["Strukturirano SITREP izvješće", "Structured SITREP Report"],
        ["Pošalji SITREP →", "Send SITREP →"],
        ["Stanje veze", "Comms Status"],
        ["Ljudstvo i pozicija", "Personnel & Position"],
        ["Tehnika i oprema", "Equipment & Gear"],
        ["Izvanredni događaji / Napomena", "Incidents / Notes"],
        ["STANJE VEZE", "COMMS STATUS"],
        ["LJUDSTVO I POZICIJA", "PERSONNEL & POSITION"],
        ["TEHNIKA I OPREMA", "EQUIPMENT & GEAR"],
        ["IZVANREDNI DOGAĐAJI / NAPOMENA", "INCIDENTS / NOTES"],
        ["POSLANO", "SENT"],
        ["PRIMLJENO", "RECEIVED"],
        ["Pošalji kopiju i u chat (privatna poruka / odabrani kanal)", "Also send a copy to chat (DM / selected channel)"],
        ["Kome šaljete SITREP (tko smije vidjeti)", "SITREP Recipient (who can view)"],
        ["🔒 Kome šaljete SITREP (tko smije vidjeti)", "🔒 SITREP Recipient (who can view)"],
        ["TACTICAL CHAT SYSTEM • OBRAZAC", "TACTICAL CHAT SYSTEM • FORM"],
        ["TACTICAL CHAT SYSTEM • KARTA", "TACTICAL CHAT SYSTEM • MAP"],
        ["TACTICAL CHAT SYSTEM • POSTAVKE", "TACTICAL CHAT SYSTEM • SETTINGS"],
        ["PIN pri svakom ulasku", "PIN on every entry"],
        ["Traži šifru svaki put pri ulasku u zaključani kanal", "Require PIN every time entering a locked channel"],
        ["Nema aktivnih zapovijedi ni hitnih obavijesti.", "No active orders or urgent alerts."],
        ["Nema aktivnih zapovijedi ni hitnih obavijesti. Koristite gornji obrazac za objavu nove zapovijedi.", "No active orders or urgent alerts. Use the form above to publish a new order."],
        ["Operativna ploča je prazna. Dodajte prvu zadaću, smjenu ili bilješku iznad.", "Operational board is empty. Add your first task, shift, or note above."],
        ["Nema privatnih ni upućenih SITREP izvješća za vas.", "No private or addressed SITREP reports for you."],
        ["Upoznat/a sam", "Acknowledged"],
        ["Označi da si upoznat/a", "Mark as acknowledged"],
        ["Nitko još nije označio da je upoznat sa zapovijedi.", "No one has acknowledged this order yet."],
        ["HITNO", "URGENT"],
        ["● OPERATIVNO", "● OPERATIONAL"],
        ["INFO", "INFO"],
        ["VISOK", "HIGH"],
        ["REDOVNO", "NORMAL"],
        ["Visok prioritet", "High priority"],
        ["Redovno", "Normal"],
        ["Informativno", "Informational"],
        ["Preuzmi", "Download"],
        ["UREĐIVANJE OZNAKE", "EDIT MARKER"],
        ["← Popis", "← List"],
        ["Naziv / Oznaka", "Name / Label"],
        ["Pripadnost (Boja)", "Affiliation (Color)"],
        ["Simbol jedinice (NATO)", "Unit Symbol (NATO)"],
        ["Ešalon / Veličina", "Echelon / Size"],
        ["Smjer kretanja / Azimut (°)", "Heading / Azimuth (°)"],
        ["Prikaži strelicu smjera", "Show heading arrow"],
        ["Radijus zone (km, min 0.1)", "Zone radius (km, min 0.1)"],
        ["Isprekidana linija (planirano)", "Dashed line (planned)"],
        ["Taktička bilješka", "Tactical note"],
        ["Prijateljske (Plavi / HV)", "Friendly (Blue)"],
        ["Protivničke (Crveni)", "Hostile (Red)"],
        ["Neutralne (Zeleni)", "Neutral (Green)"],
        ["Nepoznato (Žuti)", "Unknown (Yellow)"],
        ["Odaberite alat za uređivanje taktičke karte", "Select a tool to edit the tactical map"],
        ["Karta je prazna.", "Map is empty."],
        ["Odaberite alat gore (Jedinica, Smjer, Zona...) i kliknite na kartu.", "Select a tool above (Unit, Direction, Zone...) and click on the map."],
        ["Postavke spremljene", "Settings saved"],
        ["Animacije sučelja su aktivne.", "UI animations enabled."],
        ["Animacije sučelja su isključene.", "UI animations disabled."],
        ["Postavke vraćene", "Defaults restored"],
        ["Vraćene su zadane postavke i animacije.", "Default settings and animations restored."],
        ["⚡ HITNA ZAPOVIJED", "⚡ URGENT ORDER"],
        ["Nova zapovijed", "New order"],
        ["📋 Novo SITREP izvješće", "📋 New SITREP Report"],
        ["Neispravna pristupna lozinka.", "Invalid access password."],
        ["Pogrešan PIN. Pokušajte ponovno.", "Incorrect PIN. Please try again."],
        ["Izlaz iz aplikacije", "Exit application"],
        ["Jeste li sigurni da želite zatvoriti TACTICAL CHAT SYSTEM?", "Are you sure you want to close TACTICAL CHAT SYSTEM?"],
        ["Da, izađi", "Yes, exit"],
        ["Prvo dvoklikom uđite u kanal da biste poslali poruku.", "Double-click a channel first to send a message."],
        ["Osvježi status", "Refresh status"],
        ["Izvezi zapisnik (.txt)", "Export log (.txt)"],
        ["Izvezi chat (.txt)", "Export chat (.txt)"],
        ["Online operateri", "Online operators"],
        ["Kanali / Poruke", "Channels / Messages"],
        ["Backup snapshotovi", "Backup snapshots"],
        ["Pohranjene datoteke", "Stored files"],
        ["Zapovijedi / Zadaće", "Orders / Tasks"],
        ["Poslužitelj & Uptime", "Server & Uptime"],
        ["Aktivni korisnici u LAN mreži", "Active users on LAN"],
        ["Ukupno kanala / razmijenjenih poruka", "Total channels / exchanged messages"],
        ["Automatski svakih 5 min + WAL oporavak", "Automatic every 5 min + WAL recovery"],
        ["Trajna pohrana u data/uploads (do 50 MB)", "Persistent storage in data/uploads (up to 50 MB)"],
        ["Aktivnih ACK obavijesti i zadaća", "Active ACK notices and tasks"],
        ["◧ Sakrij bočni", "◧ Hide sidebar"],
        ["◨ Prikaži bočni", "◨ Show sidebar"],
        ["⛶ Puni zaslon", "⛶ Fullscreen"],
        ["⤢ Izađi (F11)", "⤢ Exit (F11)"],
        ["Otvoreno u prozoru", "Open in window"],
        ["Fokusiraj prozor", "Focus window"],
        ["Nema poruka u kanalu", "No messages in channel"],
        ["📍 Skok na lokaciju...", "📍 Jump to location..."],
        ["automatski prikazuje zone", "automatically displays zones"],
        ["i metričke kvadrate (100 km → 10 km → 1 km → 100 m).", "and metric grid squares (100 km → 10 km → 1 km → 100 m)."]
    ]);

    const DYNAMIC_REGEX_RULES = [
        [/^(\d+)\s+oznaka$/i, "$1 markers"],
        [/^AKTIVNE OZNAKE \((\d+)\)$/i, "ACTIVE MARKERS ($1)"],
        [/^KORISNICI U MREŽI \((\d+)\)$/i, "ONLINE USERS ($1)"],
        [/^TCS • AKTIVNI KANAL:\s*GLAVNI OPERATIVNI KANAL$/i, "TCS • ACTIVE CHANNEL: MAIN OPERATIONAL CHANNEL"],
        [/^TCS • AKTIVNI KANAL:\s*(.+)$/i, "TCS • ACTIVE CHANNEL: $1"],
        [/^TACTICAL CHAT SYSTEM • ZAJEDNIČKI KANAL.*$/i, "TACTICAL CHAT SYSTEM • SHARED CHANNEL • AES-256-GCM"],
        [/^Upućeno:\s*Svi operateri$/i, "To: All operators"],
        [/^Upućeno:\s*(.+)$/i, "To: $1"],
        [/^Upoznati sa zapovijedi \((\d+)\):$/i, "Acknowledged ($1):"],
        [/^Nema poruka u kanalu (.+)\.$/i, "No messages in channel $1."],
        [/^Trenutno niste ušli ni u jedan kanal unutar TACTICAL CHAT SYSTEMA\.$/i, "You have not joined any channel in TACTICAL CHAT SYSTEM yet."],
        [/^Povuci kartu za kretanje • Kotačić za zoom do Z20 \(~5 m\) • Klikni ili po.*$/i, "Drag map to pan • Scroll to zoom up to Z20 (~5 m) • Click or drag markers • Ctrl+Z undo"],
        [/^Kliknite na kartu za postavljanje.*$/i, "Click on the map to place the marker."],
        [/^Server na (.+) ne odgovara \(timeout\)\.$/i, "Server at $1 is not responding (timeout)."],
        [/^Greška spajanja na server:\s*(.+)$/i, "Server connection error: $1"]
    ];

    // Protected selectors whose user-authored text must NEVER be auto-translated
    const PROTECTED_SELECTOR = ".tcc-msg-bubble, .tcc-msg-author, .tcc-nav-row-name, .tcc-ch-group-title, .tcc-order-body, .tcc-sitrep-field strong, .tcc-roster-name, .tcc-roster-rank, .tcc-task-title, .tcs-nato-label, .tcs-map-text-badge, input, textarea, code, pre";

    function resolveInitialLang() {
        try {
            const saved = localStorage.getItem(STORAGE_KEY);
            if (saved === "en" || saved === "hr") return saved;
        } catch (_) {}
        try {
            const urlLang = new URLSearchParams(window.location.search).get("lang");
            if (urlLang === "en" || urlLang === "hr") return urlLang;
        } catch (_) {}
        return "hr";
    }

    let currentLang = resolveInitialLang();
    const listeners = new Set();
    let domObserver = null;
    let isTranslatingDom = false;

    function t(key, vars) {
        const table = DICT[currentLang] || DICT.hr;
        let val = table[key] !== undefined ? table[key] : (DICT.hr[key] !== undefined ? DICT.hr[key] : key);
        if (vars && typeof vars === "object") {
            for (const [k, v] of Object.entries(vars)) {
                val = val.replace(new RegExp(`\\{${k}\\}`, "g"), String(v));
            }
        }
        return val;
    }

    function translateTextString(raw) {
        if (currentLang !== "en" || !raw) return raw;
        const trimmed = raw.trim();
        if (!trimmed) return raw;
        if (DYNAMIC_HR_TO_EN.has(trimmed)) {
            return raw.replace(trimmed, DYNAMIC_HR_TO_EN.get(trimmed));
        }
        for (const [rx, repl] of DYNAMIC_REGEX_RULES) {
            if (rx.test(trimmed)) {
                return raw.replace(trimmed, trimmed.replace(rx, repl));
            }
        }
        return raw;
    }

    function translateSubtreeForEn(root) {
        if (currentLang !== "en" || !root) return;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
            const parent = node.parentElement;
            if (!parent) continue;
            if (parent.closest(PROTECTED_SELECTOR)) continue;
            if (parent.hasAttribute("data-i18n")) continue;
            const orig = node.__tcsOrigHr !== undefined ? node.__tcsOrigHr : node.nodeValue;
            const next = translateTextString(orig);
            if (next !== orig) {
                if (node.__tcsOrigHr === undefined) node.__tcsOrigHr = orig;
                if (node.nodeValue !== next) node.nodeValue = next;
            }
        }
    }

    function restoreSubtreeToHr(root) {
        if (!root) return;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
            if (node.__tcsOrigHr !== undefined) {
                node.nodeValue = node.__tcsOrigHr;
            }
        }
    }

    function applyDomTranslations(root = document) {
        isTranslatingDom = true;
        try {
            document.documentElement.lang = currentLang;

            root.querySelectorAll("[data-i18n]").forEach((el) => {
                const key = el.getAttribute("data-i18n");
                if (key) el.textContent = t(key);
            });

            root.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
                const key = el.getAttribute("data-i18n-placeholder");
                if (key) el.setAttribute("placeholder", t(key));
            });

            root.querySelectorAll("[data-i18n-title]").forEach((el) => {
                const key = el.getAttribute("data-i18n-title");
                if (key) el.setAttribute("title", t(key));
            });

            // Translate rank options while preserving underlying values
            const rankSel = document.getElementById("rankSelect");
            if (rankSel) {
                Array.from(rankSel.options).forEach((opt) => {
                    if (!opt.value) {
                        opt.textContent = t("login.rankPlaceholder");
                    } else {
                        const rk = `rank.${opt.value}`;
                        if (DICT[currentLang][rk]) opt.textContent = DICT[currentLang][rk];
                    }
                });
            }

            // Update all HR | EN toggle pills & Settings dropdown
            document.querySelectorAll(".tcs-lang-toggle-btn").forEach((btn) => {
                btn.innerHTML = `<span class="${currentLang === "hr" ? "is-active" : ""}">HR</span><span class="tcs-lang-sep">/</span><span class="${currentLang === "en" ? "is-active" : ""}">EN</span>`;
                btn.title = currentLang === "hr" ? "Switch language to English (EN)" : "Prebaci jezik na hrvatski (HR)";
            });

            const optLang = document.getElementById("optLanguage");
            if (optLang) optLang.value = currentLang;

            if (currentLang === "en") {
                translateSubtreeForEn(document.body);
            } else {
                restoreSubtreeToHr(document.body);
            }
        } finally {
            isTranslatingDom = false;
        }
    }

    function ensureObserver() {
        if (domObserver || !document.body) return;
        domObserver = new MutationObserver((mutations) => {
            if (isTranslatingDom || currentLang !== "en") return;
            isTranslatingDom = true;
            try {
                for (const m of mutations) {
                    if (m.type === "childList") {
                        m.addedNodes.forEach((n) => {
                            if (n.nodeType === 1) translateSubtreeForEn(n);
                            else if (n.nodeType === 3 && n.parentElement && !n.parentElement.closest(PROTECTED_SELECTOR)) {
                                const orig = n.nodeValue;
                                const next = translateTextString(orig);
                                if (next !== orig) {
                                    if (n.__tcsOrigHr === undefined) n.__tcsOrigHr = orig;
                                    n.nodeValue = next;
                                }
                            }
                        });
                    }
                }
            } finally {
                isTranslatingDom = false;
            }
        });
        domObserver.observe(document.body, { childList: true, subtree: true });
    }

    function setLang(lang, { persist = true } = {}) {
        const next = lang === "en" ? "en" : "hr";
        currentLang = next;
        if (persist) {
            try { localStorage.setItem(STORAGE_KEY, next); } catch (_) {}
        }
        applyDomTranslations(document);
        listeners.forEach((cb) => {
            try { cb(currentLang); } catch (_) {}
        });
    }

    function toggleLang() {
        setLang(currentLang === "hr" ? "en" : "hr");
    }

    function onChange(cb) {
        if (typeof cb === "function") listeners.add(cb);
    }

    document.addEventListener("DOMContentLoaded", () => {
        ensureObserver();
        applyDomTranslations(document);
        document.querySelectorAll(".tcs-lang-toggle-btn").forEach((btn) => {
            btn.addEventListener("click", () => toggleLang());
        });
    });

    global.TCS_I18N = {
        getLang: () => currentLang,
        setLang,
        toggleLang,
        t,
        applyDomTranslations,
        onChange
    };
})(window);
