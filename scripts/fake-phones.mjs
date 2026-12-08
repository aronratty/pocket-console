// Simulated phones for testing without hardware.
//   node scripts/fake-phones.mjs ROOM [COUNT]          (WS_URL=wss://host/ws to target a deployed relay)
// stdin JSON: {"slot":1,"leftStick":{"x":0,"y":-1},"buttons":["SHOOT"],"ms":200}
import readline from 'node:readline';
const [roomCode, count = '4'] = process.argv.slice(2);
const phones = [];
for (let slot = 1; slot <= Number(count); slot++) {
  const socket = new WebSocket(process.env.WS_URL || 'ws://localhost:8080/ws');
  const phone = {slot, socket, sequence:0, leftStick:{x:0,y:0}, rightStick:{x:0,y:0}, buttons:[]}; phones.push(phone);
  socket.onerror = event => console.error('socket error', slot, event.message);
  socket.onclose = event => console.log('socket closed', slot, event.code);
  socket.onopen = () => socket.send(JSON.stringify({type:'JOIN_CONSOLE',roomCode}));
  socket.onmessage = event => { const m = JSON.parse(event.data); if(m.type === 'CONTROLLER_JOINED') { phone.slot = m.playerSlot; phone.joined = true; } if (m.type === 'CONTROLLER_JOINED' || m.type === 'JOINED' || m.type === 'ERROR') console.log(JSON.stringify({client:slot,slot:m.playerSlot,type:m.type,message:m.message})); };
}
const timer = setInterval(() => phones.forEach(p => { if(p.joined && p.socket.readyState === 1) p.socket.send(JSON.stringify({type:'CONTROLLER_INPUT',sequence:p.sequence++,leftStick:p.leftStick,rightStick:p.rightStick,buttons:p.buttons})); }), 33);
readline.createInterface({input:process.stdin}).on('line', line => {
  try { const command = JSON.parse(line), p = phones.find(p => p.slot === (command.slot ?? 1)); if(!p)return;
    Object.assign(p, {leftStick:command.leftStick??{x:0,y:0},rightStick:command.rightStick??{x:0,y:0},buttons:command.buttons??[]});
    setTimeout(() => Object.assign(p,{leftStick:{x:0,y:0},rightStick:{x:0,y:0},buttons:[]}), command.ms??100);
  } catch(e) { console.error(e.message); }
});
process.on('SIGINT', () => {clearInterval(timer); phones.forEach(p=>p.socket.close()); process.exit();});
console.log(`Connecting ${count} fake phones to room ${roomCode}. Ctrl-C releases them.`);
