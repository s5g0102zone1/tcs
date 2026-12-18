/* Tactical Chat System (TCS) — Complete Live Bilingual Engine (HR / EN)
 * Zero-restart switching across ALL views, modals, tooltips, placeholders,
 * dropdowns, tactical map symbols & inspector, while preserving user messages
 * and custom channel/group names.
 */
(function (global) {
    "use strict";

    const STORAGE_KEY = "tcsLanguage";

    const DICT = {
        hr: {
            "login.kicker": "OPERATIVNI SUSTAV • KLIJENT",
            "login.heroDesc": "Zatvoreni LAN komunikacijski sustav za sigurnu taktičku koordinaciju, operativne kanale, privatne poruke i razmjenu datoteka u stvarnom vremenu.",
            "login.lanBadge": "ZATVORENA LAN MREŽA • AES-256",
            "login.stepBadge": "TCS • AUTORIZACIJA PRISTUPA",
            "login.heading": "Prijava u TACTICAL CHAT SYSTEM",
            "login.subtitle": "Unesite službene podatke i pristupnu šifru za spajanje na poslužitelj.",
            "login.subtitleLdap": "Prijava putem LDAP / Samba AD domenskog računa (ime i postrojba učitavaju se automatski).",
            "login.subtitleOpenLdap": "Prijava putem OpenLDAP / FreeIPA računa (ime i postrojba učitavaju se automatski).",
            "login.subtitleSamba": "Prijava putem Samba AD / Active Directory računa (ime i postrojba učitavaju se automatski).",
            "login.namePh": "Ime i prezime (npr. Ivan Horvat)",
            "login.rankPlaceholder": "Odaberi čin ili dužnost...",
            "login.unitPh": "Postrojba / Ustrojstvena jedinica",
            "login.adUserPh": "LDAP / Samba korisničko ime (npr. ihorvat ili TCS\\ihorvat)",
            "login.adUserOpenLdapPh": "OpenLDAP / FreeIPA korisničko ime (npr. ihorvat)",
            "login.adUserSambaPh": "Samba AD korisničko ime (npr. ihorvat ili TCS\\ihorvat)",
            "login.adToggle": "AD / LDAP račun",
            "login.passPh": "Pristupna lozinka",
            "login.passLdapPh": "Domenska (LDAP / Samba) lozinka",
            "login.passOpenLdapPh": "OpenLDAP / FreeIPA lozinka",
            "login.passSambaPh": "Domenska (Samba AD) lozinka",
            "login.serverPh": "Poslužitelj — obavezno (npr. 192.168.100.10:3000)",
            "login.remember": "Zapamti podatke",
            "login.submit": "PRIJAVA",
            "login.connected": "✓ POVEZANO",
            "login.errMissing": "Unesite ime i prezime, čin, postrojbu, lozinku i adresu poslužitelja.",
            "login.errMissingLdap": "Unesite LDAP / Samba korisničko ime, čin, lozinku i adresu poslužitelja.",
            "login.errMissingServer": "Unesite točnu IP adresu ili naziv poslužitelja (npr. 192.168.100.10:3000).",
            "login.dockLabel": "TACTICAL CHAT SYSTEM • Prijava",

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

            "role.admin": "ADMINISTRATOR",
            "role.commander": "ZAPOVJEDNIK",
            "role.operator": "OPERATER",

            "nav.allChannels": "SVI KANALI",
            "nav.group": "Grupa",
            "nav.channel": "Kanal",
            "nav.channelHint": "1 klik na Glavni kanal za pregled • Dvoklik na ostale kanale za ulazak",
            "nav.searchPh": "Pretraži kanale i poruke...",
            "nav.mainChannel": "Glavni operativni kanal",
            "nav.ungrouped": "OSTALI KANALI",
            "nav.emptyGroup": "Nema kanala u grupi",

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

            "roster.title": "KORISNICI U MREŽI",
            "roster.rankSort": "Čin ↓",
            "roster.hint": "Dvoklik na korisnika za privatni razgovor • Desni klik na sebe za profil",
            "roster.inChannel": "U kanalu",
            "roster.notInChannel": "Nije u kanalu",
            "roster.online": "Online",
            "roster.you": "(vi)",

            "orders.title": "ZAPOVIJEDI I HITNE OBAVIJESTI (ACK)",
            "orders.sub": "Službene obavijesti s evidencijom potvrde primitka po operaterima",
            "orders.titlePh": "Naslov zapovijedi / obavijesti...",
            "orders.textPh": "Tekst zapovijedi ili upute za sve stanice...",
            "orders.publish": "Objavi zapovijed",
            "orders.targetAll": "Upućeno: Svi operateri",
            "orders.ackDone": "Upoznat/a sam",
            "orders.ackPrompt": "Označi da si upoznat/a",

            "board.title": "OPERATIVNA PLOČA, ZADAĆE I IZVJEŠĆA",
            "board.sub": "Operativne zadaće te zaštićena taktička izvješća (SITREP, MEDEVAC, UXO ID, SALUTE, LOGREQ)",
            "board.newSitrep": "Novo izvješće",
            "board.tabTasks": "Zadaće",
            "board.tabSitreps": "Taktička izvješća",
            "board.taskTitlePh": "Nova operativna zadaća ili bilješka...",
            "board.taskAssigneePh": "Nositelj / postrojba (opcionalno)",
            "board.add": "+ Dodaj",
            "board.privacyBanner": "Prikazuju se isključivo taktička izvješća (SITREP, MEDEVAC, UXO ID, SALUTE, LOGREQ) koja ste vi poslali ili koja su izravno upućena vama, vašem aktivnom kanalu ili zapovjednom lancu (ZAP/ADM). Ostali korisnici ih ne vide.",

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
            "map.mgrsPh": "MGRS / Lat,Lon...",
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

            "files.title": "RAZMJENJENE DATOTEKE • TACTICAL CHAT SYSTEM",
            "files.sub": "Sve datoteke razmijenjene u TCS kanalima i privatnim razgovorima",
            "log.title": "TCS ZAPISNIK SUSTAVA",
            "log.sub": "Kronološki zapis mrežnih i operativnih događaja u Tactical Chat Systemu",
            "net.title": "STATUS MREŽE, BACKUP I IZVOZ",
            "net.sub": "Nadzor veze prema poslužitelju, stanje pričuvnih kopija i izvoz izvješća",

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
            "login.kicker": "OPERATIONAL SYSTEM • CLIENT",
            "login.heroDesc": "Closed LAN communications system for secure tactical coordination, operational channels, private messaging, and real-time file exchange.",
            "login.lanBadge": "CLOSED LAN NETWORK • AES-256",
            "login.stepBadge": "TCS • ACCESS AUTHORIZATION",
            "login.heading": "Sign in to TACTICAL CHAT SYSTEM",
            "login.subtitle": "Enter your official credentials and access password to connect to the server.",
            "login.subtitleLdap": "Sign in with your LDAP / Samba AD domain account (name and unit load automatically).",
            "login.subtitleOpenLdap": "Sign in with your OpenLDAP / FreeIPA account (name and unit load automatically).",
            "login.subtitleSamba": "Sign in with your Samba AD / Active Directory account (name and unit load automatically).",
            "login.namePh": "Full name (e.g. John Smith)",
            "login.rankPlaceholder": "Select rank or duty...",
            "login.unitPh": "Unit / Organizational detachment",
            "login.adUserPh": "LDAP / Samba username (e.g. jdoe or TCS\\jdoe)",
            "login.adUserOpenLdapPh": "OpenLDAP / FreeIPA username (e.g. jdoe)",
            "login.adUserSambaPh": "Samba AD username (e.g. jdoe or TCS\\jdoe)",
            "login.adToggle": "AD / LDAP account",
            "login.passPh": "Access password",
            "login.passLdapPh": "Domain (LDAP / Samba) password",
            "login.passOpenLdapPh": "OpenLDAP / FreeIPA password",
            "login.passSambaPh": "Domain (Samba AD) password",
            "login.serverPh": "Server address — required (e.g. 192.168.100.10:3000)",
            "login.remember": "Remember details",
            "login.submit": "SIGN IN",
            "login.connected": "✓ CONNECTED",
            "login.errMissing": "Please enter full name, rank, unit, password, and server address.",
            "login.errMissingLdap": "Please enter your LDAP / Samba username, rank, password, and server address.",
            "login.errMissingServer": "Please enter the exact server IP or hostname (e.g. 192.168.100.10:3000).",
            "login.dockLabel": "TACTICAL CHAT SYSTEM • Sign in",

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

            "role.admin": "ADMINISTRATOR",
            "role.commander": "COMMANDER",
            "role.operator": "OPERATOR",

            "nav.allChannels": "ALL CHANNELS",
            "nav.group": "Group",
            "nav.channel": "Channel",
            "nav.channelHint": "1 click on Main channel to preview • Double-click other channels to join",
            "nav.searchPh": "Search channels and messages...",
            "nav.mainChannel": "Main Operational Channel",
            "nav.ungrouped": "OTHER CHANNELS",
            "nav.emptyGroup": "No channels in group",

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

            "roster.title": "ONLINE USERS",
            "roster.rankSort": "Rank ↓",
            "roster.hint": "Double-click a user for private chat • Right-click yourself for profile",
            "roster.inChannel": "In channel",
            "roster.notInChannel": "Not in channel",
            "roster.online": "Online",
            "roster.you": "(you)",

            "orders.title": "ORDERS & URGENT ALERTS (ACK)",
            "orders.sub": "Official notices with per-operator receipt acknowledgement tracking",
            "orders.titlePh": "Order / alert title...",
            "orders.textPh": "Order text or instructions for all stations...",
            "orders.publish": "Publish order",
            "orders.targetAll": "Directed to: All operators",
            "orders.ackDone": "Acknowledged",
            "orders.ackPrompt": "Mark as acknowledged",

            "board.title": "OPERATIONAL BOARD, TASKS & REPORTS",
            "board.sub": "Operational tasks and restricted tactical reports (SITREP, MEDEVAC, UXO ID, SALUTE, LOGREQ)",
            "board.newSitrep": "New Report",
            "board.tabTasks": "Tasks",
            "board.tabSitreps": "Tactical Reports",
            "board.taskTitlePh": "New operational task or note...",
            "board.taskAssigneePh": "Assignee / unit (optional)",
            "board.add": "+ Add",
            "board.privacyBanner": "Only tactical reports (SITREP, MEDEVAC, UXO ID, SALUTE, LOGREQ) sent by you or addressed directly to you, your active channel, or command chain (CMD/ADM) are displayed. Other users cannot see them.",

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
            "map.mgrsPh": "MGRS / Lat,Lon...",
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

            "files.title": "SHARED FILES • TACTICAL CHAT SYSTEM",
            "files.sub": "All files exchanged in TCS channels and direct messages",
            "log.title": "TCS SYSTEM LOG",
            "log.sub": "Chronological record of network and operational events in Tactical Chat System",
            "net.title": "NETWORK STATUS, BACKUP & EXPORT",
            "net.sub": "Server connection health, backup status, and report export",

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

    // Complete exact phrase dictionary for all dynamic UI elements, modals, symbols, empty states & buttons
    const DYNAMIC_HR_TO_EN = new Map([
        ["TACTICAL CHAT SYSTEM • Prijava", "TACTICAL CHAT SYSTEM • Sign in"],
        ["TACTICAL CHAT SYSTEM • POTVRDA", "TACTICAL CHAT SYSTEM • CONFIRMATION"],
        ["TCS • UPRAVLJANJE KANALIMA", "TCS • CHANNEL MANAGEMENT"],
        ["TCS • GRUPE KANALA", "TCS • CHANNEL GROUPS"],
        ["TCS • PROFIL OPERATERA", "TCS • OPERATOR PROFILE"],
        ["TCS • ZAŠTIĆENI KANAL", "TCS • LOCKED CHANNEL"],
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
        ["Izlaz", "Exit"],
        ["Obavijest", "Notice"],
        ["Potvrda", "Confirmation"],
        ["Greška", "Error"],
        ["Kanal", "Channel"],
        ["Grupa", "Group"],
        ["Novi kanal", "New Channel"],
        ["Novi operativni kanal", "New Operational Channel"],
        ["Uredi kanal", "Edit Channel"],
        ["Uredi operativni kanal", "Edit Operational Channel"],
        ["Naziv kanala", "Channel name"],
        ["Opis kanala", "Channel description"],
        ["Grupa kanala (dodjela grupi)", "Channel group (assignment)"],
        ["— Bez grupe (samostalni kanal) —", "— No group (standalone channel) —"],
        ["Zaključaj kao privatni kanal (PRIVATE)", "Lock as private channel (PRIVATE)"],
        ["PIN za zaključani kanal (zadano 1234)", "PIN for locked channel (default 1234)"],
        ["Spremi kanal", "Save channel"],
        ["Nova grupa kanala", "New Channel Group"],
        ["Uredi grupu kanala", "Edit Channel Group"],
        ["Naziv grupe", "Group name"],
        ["Dodijeli postojeće kanale ovoj grupi (opcionalno)", "Assign existing channels to this group (optional)"],
        ["Spremi grupu", "Save group"],
        ["Nema stvorenih prilagođenih kanala za dodjelu.", "No custom channels available to assign."],
        ["Unos PIN-a kanala", "Enter Channel PIN"],
        ["Unesite pristupni PIN za ulazak u zaključani kanal:", "Enter the access PIN to join this locked channel:"],
        ["Pristupni PIN", "Access PIN"],
        ["Uđi u kanal", "Join channel"],
        ["Uređivanje profila", "Edit Profile"],
        ["Ime i prezime", "Full name"],
        ["Čin ili dužnost", "Rank or duty"],
        ["Postrojba / Ustrojstvena jedinica", "Unit / Organizational detachment"],
        ["Spremi profil", "Save profile"],
        ["Izlaz iz aplikacije", "Exit Application"],
        ["Jeste li sigurni da želite izaći iz Tactical Chat Systema?", "Are you sure you want to exit Tactical Chat System?"],
        ["Jeste li sigurni da želite zatvoriti TACTICAL CHAT SYSTEM?", "Are you sure you want to close TACTICAL CHAT SYSTEM?"],
        ["Da, izađi", "Yes, exit"],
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
        ["🔒 Kome šaljete izvješće (tko smije vidjeti)", "🔒 Report Recipient (who can view)"],
        ["Prioritet izvješća", "Report Priority"],
        ["⚡ HITNO (URGENT)", "⚡ URGENT"],
        ["▲ PRIORITETNO (PRIORITY)", "▲ PRIORITY"],
        ["● REDOVNO (ROUTINE)", "● ROUTINE"],
        ["TACTICAL CHAT SYSTEM • OBRAZAC", "TACTICAL CHAT SYSTEM • FORM"],
        ["TACTICAL CHAT SYSTEM • TAKTIČKO IZVJEŠĆE", "TACTICAL CHAT SYSTEM • TACTICAL REPORT"],
        ["◎ SALUTE / KONTAKT", "◎ SALUTE / CONTACT"],
        ["TACTICAL CHAT SYSTEM • KARTA", "TACTICAL CHAT SYSTEM • MAP"],
        ["TACTICAL CHAT SYSTEM • POSTAVKE", "TACTICAL CHAT SYSTEM • SETTINGS"],
        ["PIN pri svakom ulasku", "PIN on every entry"],
        ["Traži šifru svaki put pri ulasku u zaključani kanal", "Require PIN every time entering a locked channel"],
        ["Nema aktivnih zapovijedi ni hitnih obavijesti.", "No active orders or urgent alerts."],
        ["Nema aktivnih zapovijedi ni hitnih obavijesti. Koristite gornji obrazac za objavu nove zapovijedi.", "No active orders or urgent alerts. Use the form above to publish a new order."],
        ["Operativna ploča je prazna. Dodajte prvu zadaću, smjenu ili bilješku iznad.", "Operational board is empty. Add your first task, shift, or note above."],
        ["Nema privatnih ni upućenih SITREP izvješća za vas.", "No private or addressed SITREP reports for you."],
        ["iznad i odaberite kome želite poslati izvješće.", "above and choose who should receive the report."],
        ["Nema razmijenjenih datoteka u TACTICAL CHAT SYSTEM kanalima.", "No shared files in TACTICAL CHAT SYSTEM channels."],
        ["Upoznat/a sam", "Acknowledged"],
        ["Označi da si upoznat/a", "Mark as acknowledged"],
        ["Nitko još nije označio da je upoznat sa zapovijedi.", "No one has acknowledged this order yet."],
        ["HITNO", "URGENT"],
        ["⚡ HITNO", "⚡ URGENT"],
        ["● OPERATIVNO", "● OPERATIONAL"],
        ["INFO", "INFO"],
        ["ℹ INFO", "ℹ INFO"],
        ["VISOK", "HIGH"],
        ["REDOVNO", "NORMAL"],
        ["Visok prioritet", "High priority"],
        ["Redovno", "Normal"],
        ["Informativno", "Informational"],
        ["Preuzmi", "Download"],
        ["⬇ Izvezi TXT", "⬇ Export TXT"],
        ["↻ Osvježi", "↻ Refresh"],
        ["⬇ Poruke CSV", "⬇ Messages CSV"],
        ["⬇ Poruke TXT", "⬇ Messages TXT"],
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
        // NATO tactical unit symbols
        ["Pješaštvo", "Infantry"],
        ["Oklop / Tenk", "Armor / Tank"],
        ["Vozilo / BOV", "Vehicle / APC"],
        ["Helikopter", "Helicopter"],
        ["Topništvo", "Artillery"],
        ["PZO", "Air Defense"],
        ["Zapovjedno mjesto", "Command Post"],
        ["Izvidnica", "Recon"],
        ["Logistika", "Logistics"],
        ["Sanitet", "Medical"],
        ["Kontrolna točka", "Checkpoint"],
        ["Opasnost / Mine", "Hazard / Mines"],
        ["Odaberite alat za uređivanje taktičke karte", "Select a tool to edit the tactical map"],
        ["Karta je prazna.", "Map is empty."],
        ["Odaberite alat gore (Jedinica, Smjer, Zona...) i kliknite na kartu.", "Select a tool above (Unit, Direction, Zone...) and click on the map."],
        ["automatski prikazuje zone", "automatically displays zones"],
        ["i metričke kvadrate (100 km → 10 km → 1 km → 100 m).", "and metric grid squares (100 km → 10 km → 1 km → 100 m)."],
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
        ["Prvo dvoklikom uđite u kanal da biste poslali poruku.", "Double-click a channel first to send a message."],
        ["Osvježi status", "Refresh status"],
        ["Izvezi zapisnik (.txt)", "Export log (.txt)"],
        ["Izvezi chat (.txt)", "Export chat (.txt)"],
        ["Online operateri", "Online operators"],
        ["Kanali i poruke", "Channels & messages"],
        ["Kanali / Poruke", "Channels / Messages"],
        ["Backup snapshotovi", "Backup snapshots"],
        ["Pohranjene datoteke", "Stored files"],
        ["Zapovijedi / Zadaće", "Orders / Tasks"],
        ["Poslužitelj & Uptime", "Server & Uptime"],
        ["Aktivni korisnici u LAN mreži", "Active users on LAN"],
        ["Aktivnih korisnika u LAN mreži", "Active users on LAN"],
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
        ["Vojne lokacije i poligoni", "Military sites & ranges"],
        ["Veći gradovi", "Major cities"],
        ["Pretraži kanale i poruke...", "Search channels and messages..."],
        ["Npr. Zapovjedništvo / Izvidnica", "e.g. Command / Recon"],
        ["Kratki opis namjene kanala", "Short description of channel purpose"],
        ["Npr. Stožer (S1–S6), Logistika, Mehanizirane bojne...", "e.g. HQ (S1–S6), Logistics, Mechanized Battalions..."],
        ["Snaga, zadaća, pozivni znak...", "Strength, task, callsign..."],
        // Tooltips (title attributes)
        ["Prikaži / sakrij lozinku", "Show / hide password"],
        ["Pretraži", "Search"],
        ["Sakrij / prikaži lijevi izbornik", "Hide / show left sidebar"],
        ["Sakrij lijevi izbornik", "Hide left sidebar"],
        ["Prikaži lijevi izbornik", "Show left sidebar"],
        ["Očisti pretragu", "Clear search"],
        ["Operativni kanali (Glavni chat)", "Operational channels (Main chat)"],
        ["Zapovijedi i hitne obavijesti (ACK)", "Orders & urgent alerts (ACK)"],
        ["Operativna ploča i zadaće", "Operational board & tasks"],
        ["Taktička karta Republike Hrvatske (interaktivna)", "Tactical Map of Croatia (interactive)"],
        ["Razmjenjene datoteke", "Shared files"],
        ["TCS zapisnik", "TCS activity log"],
        ["Status mreže, backup i izvoz zapisnika", "Network status, backup & log export"],
        ["Status dostupnosti: Aktivan (klik za promjenu)", "Availability: Active (click to toggle)"],
        ["Zvučne obavijesti: Uključene (klik za utišavanje)", "Sound alerts: On (click to mute)"],
        ["Zvučne obavijesti: Utišane (klik za uključivanje)", "Sound alerts: Muted (click to unmute)"],
        ["Promijeni Dark / Light temu", "Switch Dark / Light theme"],
        ["Promijeni temu", "Switch theme"],
        ["Postavke sustava", "System settings"],
        ["Odjava iz sustava", "Sign out"],
        ["Kreiraj novu grupu kanala", "Create new channel group"],
        ["Kreiraj novi operativni kanal", "Create new operational channel"],
        ["Glavni operativni kanal — jedan klik za prikaz poruka u sredini (bez prebacivanja korisnika)", "Main Operational Channel — single click to view messages without switching your active channel"],
        ["Dvoklik na kanal za ulazak i pregled razgovora", "Double-click channel to join and view chat"],
        ["Zaključan kanal — potreban PIN pri svakom ulasku", "Locked channel — PIN required on entry"],
        ["Zatvori privatni razgovor (povijest ostaje spremljena)", "Close private chat (history stays saved)"],
        ["Izađi iz trenutnog kanala", "Leave current channel"],
        ["Prikaži poruke Glavnog operativnog kanala u sredini", "Show Main Operational Channel messages in center"],
        ["Očisti poruke", "Clear messages"],
        ["Umetni oznaku [HITNO]", "Insert [URGENT] tag"],
        ["Umetni smajlić ili taktičku ikonu", "Insert emoji or tactical icon"],
        ["Skok na NATO MGRS (npr. 33T WL 7245 6812) ili Lat, Lon (45.815, 15.981)", "Jump to NATO MGRS (e.g. 33T WL 7245 6812) or Lat, Lon (45.815, 15.981)"],
        ["Skoči na koordinatu", "Jump to coordinate"],
        ["Ukloni MGRS pin s karte (Esc)", "Remove MGRS pin from map (Esc)"],
        ["Kliknite za kopiranje MGRS koordinata (ili tipka C)", "Click to copy MGRS coordinates (or press C)"],
        ["Umetni predložak izvješća (SITREP)", "Insert SITREP report form"],
        ["Umetni taktičko izvješće (SITREP / MEDEVAC / UXO / SALUTE / LOGREQ)", "Insert tactical report (SITREP / MEDEVAC / UXO / SALUTE / LOGREQ)"],
        ["Priloži datoteku", "Attach file"],
        ["Kome je zapovijed upućena", "Order recipient"],
        ["Kreiraj privatni ili usmjereni SITREP", "Create private or directed SITREP"],
        ["Kreiraj taktičko izvješće (SITREP / MEDEVAC / UXO / SALUTE / LOGREQ)", "Create tactical report (SITREP / MEDEVAC / UXO / SALUTE / LOGREQ)"],
        ["Satelitska snimka + svi gradovi, naselja, ceste i nazivi (Google Hibrid)", "Satellite imagery + cities, roads & labels (Google Hybrid)"],
        ["Čista satelitska snimka (Google Satelit)", "Pure satellite imagery (Google Satellite)"],
        ["Cestovna karta sa svim mjestima i ulicama (Google Karta)", "Road map with cities & streets (Google Streets)"],
        ["Reljefna i terenska karta s visinama (Google Teren)", "Terrain & elevation map (Google Terrain)"],
        ["Spremi pločice trenutnog područja (+2 razine zuma) na TCS poslužitelj za offline LAN rad", "Cache map tiles for this area (+2 zoom levels) on TCS Server for offline LAN use"],
        ["Poništi zadnju radnju (Ctrl+Z)", "Undo last action (Ctrl+Z)"],
        ["Otvori taktičku kartu u zasebnom prozoru (puni zaslon / resize) sa sinkronizacijom uživo", "Open tactical map in a separate resizable/fullscreen window with live sync"],
        ["Samo glavni administrator", "Main administrator only"],
        ["Snimi kartu kao sliku i pošalji u aktivni chat kanal", "Capture map as PNG and send to active chat channel"],
        ["Preuzmi kartu kao PNG sliku", "Download map as PNG image"],
        ["Ukloni sve oznake s karte", "Clear all markers from map"],
        ["Odabir, pomicanje oznaka i vrhova (Esc)", "Select & drag markers/vertices (Esc)"],
        ["Postavi ikonu vojnika, tenka, vozila, helikoptera...", "Place infantry, tank, vehicle, helicopter icon..."],
        ["Nacrtaj smjer kretanja / napada (strelica)", "Draw direction of movement / attack arrow"],
        ["Nacrtaj liniju bojišnice ili faze", "Draw phase / front line"],
        ["Nacrtaj zonu ili sektor (poligon)", "Draw zone or sector polygon"],
        ["Postavi kružnu zonu / domet (0.1–300 km)", "Place circular range / zone (0.1–300 km)"],
        ["Dodaj tekstualnu bilješku na kartu", "Add text label on map"],
        ["Mjeri udaljenost u m/km i azimut u stupnjevima", "Measure distance (m/km) and azimuth (°)"],
        ["Završi crtanje (Enter / dvoklik)", "Finish drawing (Enter / double-click)"],
        ["Brzi skok i zumiranje na grad ili vojnu lokaciju", "Quick jump & zoom to city or military site"],
        ["Prijateljske snage (Plavi / HV)", "Friendly forces (Blue)"],
        ["Protivničke snage (Crveni)", "Hostile forces (Red)"],
        ["Neutralne / Civilne snage (Zeleni)", "Neutral / Civilian forces (Green)"],
        ["Nepoznato (Žuti)", "Unknown forces (Yellow)"],
        ["Isprekidana linija za planirane pravce", "Dashed line for planned routes"],
        ["Pješaštvo / Vojnik", "Infantry / Soldier"],
        ["Povećaj (+)", "Zoom in (+)"],
        ["Smanji (−)", "Zoom out (−)"],
        ["Maksimalni satelitski zoom (Z18)", "Maximum satellite zoom (Z18)"],
        ["Prikaži cijelu Hrvatsku (Z7)", "Fit all of Croatia (Z7)"],
        ["Ispravan NATO MGRS / UTM metrički grid (Zone 33T i 34T: 100 km / 10 km / 1 km / 100 m)", "Exact NATO MGRS / UTM metric grid (Zones 33T & 34T: 100 km / 10 km / 1 km / 100 m)"],
        ["Prikaži hrvatske vojne lokacije i poligone", "Show Croatian military sites & training ranges"],
        ["Prikaži granice 21 županije RH", "Show 21 Croatian county boundaries"],
        ["Razina zuma Z5–Z20 (~5 m)", "Zoom level Z5–Z20 (~5 m)"],
        ["Izvuci cijelu kartu u zasebni prozor (puni zaslon / promjena veličine / sinkronizacija uživo)", "Detach full map into a separate resizable/fullscreen window with live sync"],
        ["Izvezi zapisnik u TXT", "Export log to TXT"],
        ["Izvezi poruke kanala u CSV", "Export channel messages to CSV"],
        ["Izvezi poruke kanala u TXT", "Export channel messages to TXT"],
        ["Automatski prati pomak, zoom, podlogu i slojeve iz glavnog prozora", "Automatically follow pan, zoom, style, and layers from main window"],
        ["Sakrij ili prikaži desni bočni prozor s popisom i uređivanjem oznaka", "Hide or show right sidebar inspector"],
        ["Sakrij sve trake i bočne prozore — prikaži samo čistu kartu s izmjenama", "Hide all toolbars & sidebars — show clean map only"],
        ["Puni zaslon / izlaz iz punog zaslona (F11)", "Toggle fullscreen (F11)"],
        ["Uredi kanal / dodijeli grupi", "Edit channel / assign to group"],
        ["Obriši kanal", "Delete channel"],
        ["Novi kanal u ovoj grupi", "New channel in this group"],
        ["Uredi grupu i dodijeli kanale", "Edit group & assign channels"],
        ["Obriši grupu (kanali ostaju)", "Delete group (channels kept)"]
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
        [/^Desni klik za uređivanje vlastitog profila • (.+) • (.+)$/i, "Right-click to edit your profile • $1 • $2"],
        [/^Dvoklik za privatni razgovor • (.+)$/i, "Double-click for private chat • $1"],
        [/^Server na (.+) ne odgovara \(timeout\)\.$/i, "Server at $1 is not responding (timeout)."],
        [/^Greška spajanja na server:\s*(.+)$/i, "Server connection error: $1"]
    ];

    const SITREP_DEFAULTS = {
        sitrepComms: { hr: "Veza stabilna (LAN / AES-256)", en: "Comms stable (LAN / AES-256)" },
        sitrepPersonnel: { hr: "Ljudstvo na poziciji, u punom sastavu", en: "Personnel on position, full strength" },
        sitrepGear: { hr: "Ispravno, spremno za uporabu", en: "Operational, ready for deployment" },
        sitrepNotes: { hr: "Bez izvanrednih događaja", en: "No incidents to report" }
    };

    const PROTECTED_SELECTOR = ".tcc-msg-bubble, .tcc-msg-author, .tcc-nav-row-name, .tcc-ch-group-title, .tcc-order-body, .tcc-sitrep-field strong, .tcc-roster-name, .tcc-roster-rank, .tcc-task-title, .tcs-nato-label, .tcs-map-text-badge, .tcs-mil-site-pin, input, textarea, code, pre";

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

    function translateRank(rankVal) {
        if (!rankVal) return "";
        const key = `rank.${rankVal}`;
        return (DICT[currentLang] && DICT[currentLang][key]) || rankVal;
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

    function translateElementAttributesForEn(el) {
        if (!el || el.nodeType !== 1) return;
        if (el.hasAttribute("title") && !el.hasAttribute("data-i18n-title") && !el.classList.contains("tcs-mil-site-pin")) {
            const cur = el.getAttribute("title");
            const orig = el.__tcsOrigTitle !== undefined ? el.__tcsOrigTitle : cur;
            let next = translateTextString(orig);
            if (next === orig && orig) {
                next = orig.replace("Aktivan", "Active").replace("Nije u kanalu", "Not in channel").replace("U kanalu", "In channel");
            }
            if (next !== orig) {
                if (el.__tcsOrigTitle === undefined) el.__tcsOrigTitle = orig;
                if (cur !== next) el.setAttribute("title", next);
            }
        }
        if (el.hasAttribute("placeholder") && !el.hasAttribute("data-i18n-placeholder")) {
            const cur = el.getAttribute("placeholder");
            const orig = el.__tcsOrigPh !== undefined ? el.__tcsOrigPh : cur;
            const next = translateTextString(orig);
            if (next !== orig) {
                if (el.__tcsOrigPh === undefined) el.__tcsOrigPh = orig;
                if (cur !== next) el.setAttribute("placeholder", next);
            }
        }
        if (el.tagName === "OPTGROUP" && el.hasAttribute("label")) {
            const cur = el.getAttribute("label");
            const orig = el.__tcsOrigLabel !== undefined ? el.__tcsOrigLabel : cur;
            const next = translateTextString(orig);
            if (next !== orig) {
                if (el.__tcsOrigLabel === undefined) el.__tcsOrigLabel = orig;
                if (cur !== next) el.setAttribute("label", next);
            }
        }
    }

    function translateSubtreeForEn(root) {
        if (currentLang !== "en" || !root) return;
        if (root.nodeType === 1) translateElementAttributesForEn(root);
        root.querySelectorAll?.("[title], [placeholder], optgroup[label]").forEach(translateElementAttributesForEn);

        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
            const parent = node.parentElement;
            if (!parent || parent.tagName === "SCRIPT" || parent.tagName === "STYLE") continue;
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
        root.querySelectorAll?.("[title], [placeholder], optgroup[label]").forEach((el) => {
            if (el.__tcsOrigTitle !== undefined) el.setAttribute("title", el.__tcsOrigTitle);
            if (el.__tcsOrigPh !== undefined) el.setAttribute("placeholder", el.__tcsOrigPh);
            if (el.__tcsOrigLabel !== undefined) el.setAttribute("label", el.__tcsOrigLabel);
        });
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
            if (node.__tcsOrigHr !== undefined) {
                node.nodeValue = node.__tcsOrigHr;
            }
        }
    }

    function applyRankSelectOptions(selectEl) {
        if (!selectEl) return;
        Array.from(selectEl.options).forEach((opt) => {
            if (!opt.value) {
                opt.textContent = t("login.rankPlaceholder");
            } else {
                const rk = `rank.${opt.value}`;
                if (DICT[currentLang][rk]) opt.textContent = DICT[currentLang][rk];
            }
        });
    }

    function applySitrepDefaultValues() {
        for (const [id, pair] of Object.entries(SITREP_DEFAULTS)) {
            const el = document.getElementById(id);
            if (!el) continue;
            if (currentLang === "en" && el.value === pair.hr) {
                el.value = pair.en;
            } else if (currentLang === "hr" && el.value === pair.en) {
                el.value = pair.hr;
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

            applyRankSelectOptions(document.getElementById("rankSelect"));
            applyRankSelectOptions(document.getElementById("editProfileRank"));
            applySitrepDefaultValues();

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
                    } else if (m.type === "attributes" && m.target && m.target.nodeType === 1) {
                        translateElementAttributesForEn(m.target);
                    }
                }
            } finally {
                isTranslatingDom = false;
            }
        });
        domObserver.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["title", "placeholder"]
        });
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
        translateRank,
        applyDomTranslations,
        onChange
    };
})(window);
