const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  maxHttpBufferSize: 4 * 1024 * 1024
});

app.use(express.static(path.join(__dirname, 'public')));

const players = {};
const lanterns = [];
const palette = ['#4d88a8', '#b84a62', '#c88a32', '#478c68', '#7c639e', '#a85d79'];
const fortunes = [
  'โชคดีรับต้นปี การงานราบรื่น ผู้ใหญ่เมตตา',
  'การเงินคล่องตัว มีจังหวะดีให้ขยับขยาย',
  'สุขภาพแข็งแรง จิตใจสงบ คนรอบข้างสนับสนุน',
  'เดินทางปลอดภัย แคล้วคลาด มีข่าวดีที่รอคอย'
];

io.on('connection', (socket) => {
  const player = {
    id: socket.id,
    name: `Guest_${socket.id.slice(0, 4)}`,
    color: palette[Math.floor(Math.random() * palette.length)],
    x: (Math.random() - 0.5) * 200,
    z: 220 + (Math.random() - 0.5) * 80,
    facing: -Math.PI / 2,
    walkPhase: 0,
    moving: false,
    isSpeaking: false,
    talkLevel: 0,
    emote: null,
    emoteUntil: 0,
    chatMsg: '',
    chatTime: 0
  };

  players[socket.id] = player;

  socket.emit('initState', {
    players,
    lanterns: lanterns.slice(-30)
  });
  socket.broadcast.emit('newPlayer', player);

  socket.on('setProfile', ({ name, color }) => {
    const p = players[socket.id];
    if (!p) return;
    if (typeof name === 'string' && name.trim()) {
      p.name = name.trim().slice(0, 15);
    }
    if (typeof color === 'string' && color) {
      p.color = color;
    }
    io.emit('playerUpdated', p);
  });

  socket.on('move', (data) => {
    const p = players[socket.id];
    if (!p || !data) return;
    Object.assign(p, {
      x: Number(data.x) || p.x,
      z: Number(data.z) || p.z,
      facing: typeof data.facing === 'number' ? data.facing : p.facing,
      walkPhase: typeof data.walkPhase === 'number' ? data.walkPhase : p.walkPhase,
      moving: Boolean(data.moving)
    });
    socket.broadcast.emit('playerMoved', p);
  });

  socket.on('emote', (type) => {
    const p = players[socket.id];
    if (!p) return;
    p.emote = type;
    p.emoteUntil = Date.now() + 2600;
    io.emit('playerEmote', { id: socket.id, emote: p.emote, emoteUntil: p.emoteUntil });
  });

  socket.on('chat', (msg) => {
    const p = players[socket.id];
    if (!p) return;
    const clean = String(msg || '').trim().slice(0, 60);
    if (!clean) return;
    p.chatMsg = clean;
    p.chatTime = Date.now() + 6000;
    io.emit('playerChat', { id: socket.id, msg: p.chatMsg, chatTime: p.chatTime });
  });

  socket.on('makeWish', (wishText) => {
    const p = players[socket.id];
    if (!p) return;
    const cleanWish = String(wishText || 'ขอให้ปี 2027 โชคดีทั้งปี').trim().slice(0, 34);
    const lantern = {
      id: `${socket.id}-${Date.now()}`,
      x: p.x + (Math.random() - 0.5) * 50,
      y: p.z - 20,
      vy: -0.8 - Math.random() * 0.4,
      drift: (Math.random() - 0.5) * 0.35,
      wish: cleanWish,
      owner: p.name,
      alpha: 1
    };
    lanterns.push(lantern);
    if (lanterns.length > 70) lanterns.shift();
    io.emit('lanternCreated', lantern);
    const fortune = fortunes[Math.floor(Math.random() * fortunes.length)];
    socket.emit('fortuneResult', { wish: cleanWish, fortune });
  });

  socket.on('launchFirework', (pos) => {
    io.emit('fireworkLaunched', {
      x: Number(pos?.x) || 0,
      y: Number(pos?.y) || -140
    });
  });

  socket.on('speaking', (payload) => {
    const p = players[socket.id];
    if (!p) return;
    if (typeof payload === 'boolean') {
      p.isSpeaking = payload;
      p.talkLevel = payload ? 0.65 : 0;
    } else {
      p.isSpeaking = Boolean(payload?.isSpeaking);
      p.talkLevel = Math.max(0, Math.min(1, Number(payload?.talkLevel) || 0));
    }
    socket.broadcast.emit('playerSpeaking', {
      id: socket.id,
      isSpeaking: p.isSpeaking,
      talkLevel: p.talkLevel
    });
  });

  socket.on('voice-offer', (d) => io.to(d.to).emit('voice-offer', { from: socket.id, offer: d.offer }));
  socket.on('voice-answer', (d) => io.to(d.to).emit('voice-answer', { from: socket.id, answer: d.answer }));
  socket.on('voice-ice', (d) => io.to(d.to).emit('voice-ice', { from: socket.id, candidate: d.candidate }));

  socket.on('disconnect', () => {
    if (players[socket.id]) {
      delete players[socket.id];
      io.emit('playerDisconnected', socket.id);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Temple Plaza running on ${PORT}`));
