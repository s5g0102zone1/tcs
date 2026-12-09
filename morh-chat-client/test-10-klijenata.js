const { io } = require('socket.io-client');

// Podesite adresu i port vašeg servera (za lokalni test ostavite localhost)
const SERVER_URL = 'http://localhost:3000';
const BROJ_KLIJENATA = 10;

const klijenti = [];

console.log(`Pokrećem simulaciju ${BROJ_KLIJENATA} istovremenih klijenata prema ${SERVER_URL}...\n`);

for (let i = 1; i <= BROJ_KLIJENATA; i++) {
  const korisnickoIme = `Test_Vojnik_${i}`;

  const socket = io(SERVER_URL, {
    transports: ['websocket', 'polling'],
    reconnection: false
  });

  socket.on('connect', () => {
    console.log(`[SPOJEN] ${korisnickoIme} (Socket ID: ${socket.id})`);

    // Standardni događaji prijave (prilagodite ako vaš server koristi drugi naziv eventa, npr. 'login')
    socket.emit('register', { username: korisnickoIme });
    socket.emit('join', korisnickoIme);
    socket.emit('user-joined', { username: korisnickoIme });

    // Svaki klijent šalje testnu poruku s malim razmakom
    setTimeout(() => {
      const tekstPoruke = `Pozdrav sa stanice ${i} - provjera veze (${new Date().toLocaleTimeString()})`;

      // Šalje najčešće nazive događaja za poruku (server će obraditi onaj koji sluša)
      socket.emit('chat-message', { sender: korisnickoIme, text: tekstPoruke, message: tekstPoruke });
      socket.emit('message', { sender: korisnickoIme, text: tekstPoruke, message: tekstPoruke });

      console.log(`[POSLANO] ${korisnickoIme}: "${tekstPoruke}"`);
    }, i * 600);
  });

  // Praćenje dolaznih poruka na 1. klijentu da ne zatrpavamo konzolu 10 puta istim ispisom
  if (i === 1) {
    socket.on('chat-message', (data) => {
      console.log(`\n<-- [PRIMLJENO NA KLIJENTU 1] Od: ${data.sender || 'Nepoznato'} | Tekst: ${data.text || data.message}`);
    });
    socket.on('message', (data) => {
      console.log(`\n<-- [PRIMLJENO NA KLIJENTU 1] Od: ${data.sender || 'Nepoznato'} | Tekst: ${data.text || data.message}`);
    });
  }

  socket.on('connect_error', (err) => {
    console.error(`[GREŠKA SPAJANJA] ${korisnickoIme}: ${err.message}`);
  });

  klijenti.push(socket);
}

// Automatsko odspajanje nakon 15 sekundi (ili pritisnite Ctrl+C za prekid)
setTimeout(() => {
  console.log('\nTest završen. Odspajam sve testne klijente...');
  klijenti.forEach((s) => s.disconnect());
  process.exit(0);
}, 15000);