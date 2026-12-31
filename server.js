const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  maxHttpBufferSize: 4 * 1024 * 1024 // รองรับรูปที่บีบอัดแล้วสูงสุด ~4MB
});

app.use(express.static(path.join(__dirname, 'public')));

const rooms = {}; // { [roomCode]: { players: {}, lanterns: [], messages: [] } }
const palette = ['#38bdf8', '#f43f5e', '#f59e0b', '#10b981', '#a855f7', '#ec4899'];

function ensureRoom(code) {
  const clean = String(code || 'MAIN').toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 12) || 'MAIN';
  if (!rooms[clean]) {
    rooms[clean] = { players: {}, lanterns: [], messages: [] };
  }
  return { code: clean, room: rooms[clean] };
}

io.on('connection', (socket) => {
  let currentRoom = 'MAIN';

  socket.on('joinRoom', ({ name, color, roomCode }) => {
    const { code, room } = ensureRoom(roomCode);

    // ออกจากห้องเก่าถ้ามี
    if (rooms[currentRoom] && rooms[currentRoom].players[socket.id]) {
      delete rooms[currentRoom].players[socket.id];
      socket.leave(currentRoom);
      io.to(currentRoom).emit('playerLeft', socket.id);
    }

    currentRoom = code;
    socket.join(currentRoom);

    const player = {
      id: socket.id,
      room: currentRoom,
      name: String(name || `Guest_${socket.id.slice(0, 4)}`).trim().slice(0, 15) || 'Guest',
      color: color || palette[Math.floor(Math.random() * palette.length)],
      x: (Math.random() - 0.5) * 240,
      z: 240 + (Math.random() - 0.5) * 100,
      facing: -Math.PI / 2,
      walkPhase: 0,
      moving: false,
      isSpeaking: false,
      emote: null,
      emoteUntil: 0,
      bubble: '',
      bubbleUntil: 0
    };

    room.players[socket.id] = player;

    socket.emit('roomJoined', {
      roomCode: currentRoom,
      players: room.players,
      lanterns: room.lanterns.slice(-30),
      messages: room.messages.slice(-30)
    });
    socket.to(currentRoom).emit('playerJoined', player);
  });

  socket.on('move', (data) => {
    const room = rooms[currentRoom];
    const p = room && room.players[socket.id];
    if (!p) return;
    Object.assign(p, {
      x: data.x,
      z: data.z,
      facing: data.facing ?? p.facing,
      walkPhase: data.walkPhase ?? p.walkPhase,
      moving: Boolean(data.moving)
    });
    socket.to(currentRoom).emit('playerMoved', p);
  });

  socket.on('emote', (type) => {
    const room = rooms[currentRoom];
    const p = room && room.players[socket.id];
    if (!p) return;
    p.emote = type;
    p.emoteUntil = Date.now() + 2600;
    io.to(currentRoom).emit('playerEmote', { id: socket.id, emote: type, emoteUntil: p.emoteUntil });
  });

  socket.on('chatMessage', ({ text, image }) => {
    const room = rooms[currentRoom];
    const p = room && room.players[socket.id];
    if (!p) return;

    const cleanText = String(text || '').trim().slice(0, 180);
    const hasImage = typeof image === 'string' && image.startsWith('data:image/') && image.length < 2_500_000;
    if (!cleanText && !hasImage) return;

    const msg = {
      id: `${socket.id}-${Date.now()}`,
      senderId: socket.id,
      senderName: p.name,
      color: p.color,
      text: cleanText,
      image: hasImage ? image : null,
      time: Date.now()
    };

    room.messages.push(msg);
    if (room.messages.length > 60) room.messages.shift();

    if (cleanText) {
      p.bubble = cleanText.slice(0, 50);
      p.bubbleUntil = Date.now() + 6000;
    }

    io.to(currentRoom).emit('chatMessage', { msg, bubble: p.bubble, bubbleUntil: p.bubbleUntil, senderId: socket.id });
  });

  socket.on('makeWish', (wishText) => {
    const room = rooms[currentRoom];
    const p = room && room.players[socket.id];
    if (!p) return;

    const lantern = {
      id: `${socket.id}-${Date.now()}`,
      x: p.x + (Math.random() - 0.5) * 50,
      y: p.z - 20,
      vy: -0.8 - Math.random() * 0.4,
      drift: (Math.random() - 0.5) * 0.35,
      wish: String(wishText || 'ขอให้ปี 2027 ปังๆ').trim().slice(0, 34),
      owner: p.name,
      alpha: 1
    };
    room.lanterns.push(lantern);
    if (room.lanterns.length > 70) room.lanterns.shift();
    io.to(currentRoom).emit('lanternCreated', lantern);
  });

  socket.on('launchFirework', (pos) => {
    io.to(currentRoom).emit('fireworkLaunched', pos);
  });

  // WebRTC Voice เฉพาะคนในห้องเดียวกัน
  socket.on('voice-offer', (d) => io.to(d.to).emit('voice-offer', { from: socket.id, offer: d.offer }));
  socket.on('voice-answer', (d) => io.to(d.to).emit('voice-answer', { from: socket.id, answer: d.answer }));
  socket.on('voice-ice', (d) => io.to(d.to).emit('voice-ice', { from: socket.id, candidate: d.candidate }));

  socket.on('speaking', (status) => {
    const room = rooms[currentRoom];
    const p = room && room.players[socket.id];
    if (!p) return;
    p.isSpeaking = Boolean(status);
    socket.to(currentRoom).emit('playerSpeaking', { id: socket.id, isSpeaking: p.isSpeaking });
  });

  socket.on('disconnect', () => {
    const room = rooms[currentRoom];
    if (room && room.players[socket.id]) {
      delete room.players[socket.id];
      io.to(currentRoom).emit('playerLeft', socket.id);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Plaza server running on ${PORT}`));
