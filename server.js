const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(express.static(path.join(__dirname, 'public')));

const players = {};
const lanterns = [];
const palette = ['#38bdf8', '#f43f5e', '#f59e0b', '#10b981', '#a855f7', '#ec4899'];

const fortunes = [
  'โชคลาภพุ่งแรง งานลื่นไหล รับปี 2027 แบบปังๆ',
  'มิตรภาพแน่นแฟ้น มีคนซัพพอร์ตตลอดปี',
  'สุขภาพแข็งแรง นอนพอ คอมไม่ค้าง เฟรมเรตนิ่ง',
  'การเงินคล่องตัว เก็บเงินอยู่ มีจังหวะต่อยอด',
  'เดินทางปลอดภัย แคล้วคลาดทุกด่าน'
];

io.on('connection', (socket) => {
  players[socket.id] = {
    id: socket.id,
    name: `Guest_${socket.id.substring(0, 4)}`,
    x: (Math.random() - 0.5) * 280,
    z: 260 + (Math.random() - 0.5) * 120,
    facing: -Math.PI / 2,
    walkPhase: 0,
    moving: false,
    color: palette[Math.floor(Math.random() * palette.length)],
    isSpeaking: false,
    emote: null,
    emoteUntil: 0,
    chatMsg: '',
    chatTime: 0
  };

  socket.emit('initState', { players, lanterns: lanterns.slice(-40) });
  socket.broadcast.emit('newPlayer', players[socket.id]);

  socket.on('setProfile', ({ name, color }) => {
    const p = players[socket.id];
    if (!p) return;
    if (name) p.name = String(name).trim().substring(0, 15) || p.name;
    if (color) p.color = color;
    io.emit('playerUpdated', p);
  });

  socket.on('move', (data) => {
    const p = players[socket.id];
    if (!p) return;
    Object.assign(p, {
      x: data.x,
      z: data.z,
      facing: data.facing ?? p.facing,
      walkPhase: data.walkPhase ?? p.walkPhase,
      moving: Boolean(data.moving)
    });
    socket.broadcast.emit('playerMoved', p);
  });

  socket.on('emote', (type) => {
    const p = players[socket.id];
    if (!p) return;
    p.emote = type;
    p.emoteUntil = Date.now() + 2600;
    io.emit('playerEmote', { id: socket.id, emote: type, emoteUntil: p.emoteUntil });
  });

  socket.on('makeWish', (wishText) => {
    const p = players[socket.id];
    if (!p) return;
    const fortune = fortunes[Math.floor(Math.random() * fortunes.length)];
    const lantern = {
      id: `${socket.id}-${Date.now()}`,
      x: p.x + (Math.random() - 0.5) * 60,
      y: p.z - 20,
      vy: -0.75 - Math.random() * 0.45,
      drift: (Math.random() - 0.5) * 0.35,
      wish: String(wishText || 'ขอให้ปี 2027 ราบรื่น').trim().substring(0, 36),
      owner: p.name,
      alpha: 1
    };
    lanterns.push(lantern);
    if (lanterns.length > 80) lanterns.shift();
    io.emit('lanternCreated', lantern);
    socket.emit('fortuneResult', { fortune, wish: lantern.wish });
  });

  socket.on('chat', (msg) => {
    const p = players[socket.id];
    if (!p || !msg || !String(msg).trim()) return;
    p.chatMsg = String(msg).trim().substring(0, 60);
    p.chatTime = Date.now() + 6500;
    io.emit('playerChat', { id: socket.id, msg: p.chatMsg, chatTime: p.chatTime });
  });

  socket.on('launchFirework', (pos) => io.emit('fireworkLaunched', pos));

  socket.on('voice-offer', (d) => io.to(d.to).emit('voice-offer', { from: socket.id, offer: d.offer }));
  socket.on('voice-answer', (d) => io.to(d.to).emit('voice-answer', { from: socket.id, answer: d.answer }));
  socket.on('voice-ice', (d) => io.to(d.to).emit('voice-ice', { from: socket.id, candidate: d.candidate }));

  socket.on('speaking', (status) => {
    const p = players[socket.id];
    if (!p) return;
    p.isSpeaking = Boolean(status);
    socket.broadcast.emit('playerSpeaking', { id: socket.id, isSpeaking: p.isSpeaking });
  });

  socket.on('disconnect', () => {
    delete players[socket.id];
    io.emit('playerDisconnected', socket.id);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Temple Plaza running on ${PORT}`));