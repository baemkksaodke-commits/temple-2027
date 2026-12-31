const socket = io();
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
const lobbyCanvas = document.getElementById('lobby-bg');
const lctx = lobbyCanvas.getContext('2d');

let width = canvas.width = lobbyCanvas.width = window.innerWidth;
let height = canvas.height = lobbyCanvas.height = window.innerHeight;

let myId = null;
let myName = 'Player';
let myColor = '#64748b';
let currentRoom = 'MAIN';
let pendingImageData = null;

let isChatCollapsed = window.matchMedia('(pointer: coarse), (max-width: 860px)').matches;
let unreadCount = 0;

let localStream = null;
let isMicOn = false;
let audioCtx = null;

const players = {};
const lanterns = [];
const peers = {};
const audios = {};
const camera = { x: 0, y: 210 };
const MAP_W = 2200;
const MAP_H = 1700;
const VOICE_RANGE = 440;

// --- ฉากหลังหน้าล็อบบี้ (ละอองนุ่มๆ ไม่นีออน) ---
const lobbyDots = Array.from({ length: 45 }, () => ({
  x: Math.random() * width,
  y: Math.random() * height,
  r: Math.random() * 1.8 + 0.6,
  vy: -0.25 - Math.random() * 0.55,
  a: Math.random() * 0.35 + 0.1
}));

function drawLobbyBg() {
  if (document.getElementById('lobby-modal').style.display === 'none') return;
  requestAnimationFrame(drawLobbyBg);
  lctx.fillStyle = '#0c0f0e';
  lctx.fillRect(0, 0, width, height);
  lobbyDots.forEach((d) => {
    d.y += d.vy;
    if (d.y < -10) { d.y = height + 10; d.x = Math.random() * width; }
    lctx.beginPath();
    lctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
    lctx.fillStyle = `rgba(214, 179, 112, ${d.a})`;
    lctx.fill();
  });
}
drawLobbyBg();

// --- พับ/เปิดกล่องแชท ---
function applyChatState() {
  const drawer = document.getElementById('chat-drawer');
  const btn = document.getElementById('toggle-chat-btn');
  const badge = document.getElementById('unread-badge');
  drawer.classList.toggle('collapsed', isChatCollapsed);
  btn.innerText = isChatCollapsed ? 'เปิดแชท' : 'ย่อ';
  if (!isChatCollapsed) {
    unreadCount = 0;
    badge.style.display = 'none';
    badge.innerText = '0';
  }
}
applyChatState();

document.getElementById('toggle-chat-btn').addEventListener('click', () => {
  isChatCollapsed = !isChatCollapsed;
  applyChatState();
});

// --- เสียงพลุ ---
function playBoom() {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const len = Math.floor(audioCtx.sampleRate * 0.42);
    const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (audioCtx.sampleRate * 0.12));
    const src = audioCtx.createBufferSource(); src.buffer = buf;
    const flt = audioCtx.createBiquadFilter(); flt.type = 'lowpass';
    flt.frequency.setValueAtTime(580, audioCtx.currentTime);
    flt.frequency.exponentialRampToValueAtTime(80, audioCtx.currentTime + 0.42);
    const g = audioCtx.createGain(); g.gain.setValueAtTime(0.14, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.42);
    src.connect(flt); flt.connect(g); g.connect(audioCtx.destination); src.start();
  } catch (_) {}
}

// --- พลุ & หญ้า ---
const fireworks = [];
const sparks = [];
const grass = Array.from({ length: 420 }, () => ({
  x: (Math.random() - 0.5) * (MAP_W - 140),
  y: (Math.random() - 0.5) * (MAP_H - 140),
  h: 7 + Math.random() * 6
}));
const softHues = [38, 46, 198, 210, 145, 25];

function spawnFw(tx, ty, boom = true) {
  const sx = tx + (Math.random() - 0.5) * 150;
  const sy = ty + 420;
  const hue = softHues[Math.floor(Math.random() * softHues.length)];
  fireworks.push({ x: sx, y: sy, ty, vx: (tx - sx) * 0.03, vy: -10.2 - Math.random() * 2.2, hue, boom });
}

function explodeFw(x, y, hue, boom) {
  if (boom) playBoom();
  for (let i = 0; i < 80; i++) {
    const a = (Math.PI * 2 / 80) * i + (Math.random() - 0.5) * 0.2;
    const sp = Math.random() * 5.4 + 1.2;
    sparks.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, hue, alpha: 0.9, decay: 0.014 + Math.random() * 0.01, trail: [] });
  }
}

setInterval(() => spawnFw((Math.random() - 0.5) * 1300, (Math.random() - 0.5) * 800, false), 1700);

function launchMyFw() {
  const me = players[myId];
  socket.emit('launchFirework', { x: me ? me.x + (Math.random() - 0.5) * 170 : 0, y: me ? me.z - 165 : -130 });
}

document.getElementById('fw-btn').addEventListener('click', launchMyFw);
document.getElementById('mob-fw').addEventListener('click', launchMyFw);
document.getElementById('wai-btn').addEventListener('click', () => socket.emit('emote', 'wai'));

function releaseWish() {
  const text = document.getElementById('chat-input').value.trim() || 'ขอให้ปี 2027 ราบรื่น';
  socket.emit('makeWish', text);
  socket.emit('emote', 'wai');
  document.getElementById('chat-input').value = '';
}
document.getElementById('wish-btn').addEventListener('click', releaseWish);
document.getElementById('mob-wish').addEventListener('click', releaseWish);

// --- ควบคุม ---
const keys = {};
const joy = { x: 0, y: 0 };
window.addEventListener('keydown', (e) => {
  if (document.activeElement.tagName === 'INPUT') return;
  keys[e.key.toLowerCase()] = true;
  if (e.code === 'Space') { e.preventDefault(); launchMyFw(); }
});
window.addEventListener('keyup', (e) => keys[e.key.toLowerCase()] = false);

const joyZone = document.getElementById('joy-zone');
const joyKnob = document.getElementById('joy-knob');
let joyActive = false;
function moveJoy(cx, cy) {
  const r = joyZone.getBoundingClientRect();
  let dx = cx - (r.left + r.width / 2), dy = cy - (r.top + r.height / 2);
  const max = 37, d = Math.hypot(dx, dy);
  if (d > max) { dx = (dx / d) * max; dy = (dy / d) * max; }
  joyKnob.style.transform = `translate(${dx}px,${dy}px)`;
  joy.x = dx / max; joy.y = dy / max;
}
joyZone.addEventListener('touchstart', (e) => { e.preventDefault(); joyActive = true; moveJoy(e.touches[0].clientX, e.touches[0].clientY); }, { passive: false });
joyZone.addEventListener('touchmove', (e) => { e.preventDefault(); if (joyActive) moveJoy(e.touches[0].clientX, e.touches[0].clientY); }, { passive: false });
const stopJoy = () => { joyActive = false; joyKnob.style.transform = 'translate(0,0)'; joy.x = 0; joy.y = 0; };
joyZone.addEventListener('touchend', stopJoy); joyZone.addEventListener('touchcancel', stopJoy);

function updateMove() {
  const me = players[myId];
  if (!me) return;
  let vx = joy.x, vy = joy.y;
  if (keys['w'] || keys['arrowup']) vy -= 1;
  if (keys['s'] || keys['arrowdown']) vy += 1;
  if (keys['a'] || keys['arrowleft']) vx -= 1;
  if (keys['d'] || keys['arrowright']) vx += 1;
  const mag = Math.hypot(vx, vy);
  if (mag > 0.08) {
    const nx = vx / Math.max(1, mag), ny = vy / Math.max(1, mag);
    const spd = 4.6;
    me.x = Math.max(-MAP_W / 2 + 50, Math.min(MAP_W / 2 - 50, me.x + nx * spd));
    me.z = Math.max(-MAP_H / 2 + 50, Math.min(MAP_H / 2 - 50, me.z + ny * spd));
    me.facing = Math.atan2(ny, nx);
    me.walkPhase += 0.24;
    me.moving = true;
    socket.emit('move', { x: me.x, z: me.z, facing: me.facing, walkPhase: me.walkPhase, moving: true });
  } else if (me.moving) {
    me.moving = false;
    socket.emit('move', { x: me.x, z: me.z, facing: me.facing, walkPhase: me.walkPhase, moving: false });
  }
  camera.x += (me.x - camera.x) * 0.12;
  camera.y += (me.z - camera.y) * 0.12;
}

// --- แชท + บีบอัดรูป ---
const imgInput = document.getElementById('img-input');
const previewChip = document.getElementById('preview-chip');

document.getElementById('pick-img-btn').addEventListener('click', () => imgInput.click());
document.getElementById('clear-img-btn').addEventListener('click', () => {
  pendingImageData = null; imgInput.value = ''; previewChip.style.display = 'none';
});

imgInput.addEventListener('change', () => {
  const file = imgInput.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (ev) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      const maxDim = 720;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      pendingImageData = c.toDataURL('image/jpeg', 0.72);
      document.getElementById('preview-name').innerText = `แนบรูป: ${file.name.slice(0, 18)}`;
      previewChip.style.display = 'flex';
    };
    img.src = ev.target.result;
  };
  reader.readAsDataURL(file);
});

function sendChat() {
  const input = document.getElementById('chat-input');
  const text = input.value.trim();
  if (!text && !pendingImageData) return;
  socket.emit('chatMessage', { text, image: pendingImageData });
  input.value = '';
  pendingImageData = null;
  imgInput.value = '';
  previewChip.style.display = 'none';
}
document.getElementById('send-btn').addEventListener('click', sendChat);
document.getElementById('chat-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendChat(); });

function appendMessage(m) {
  const box = document.getElementById('chat-messages');
  const div = document.createElement('div');
  div.className = 'msg';
  const who = document.createElement('div');
  who.className = 'who';
  who.innerText = m.senderName;
  div.appendChild(who);
  if (m.text) {
    const p = document.createElement('div');
    p.innerText = m.text;
    div.appendChild(p);
  }
  if (m.image) {
    const im = document.createElement('img');
    im.src = m.image;
    im.addEventListener('click', () => {
      document.getElementById('lightbox-img').src = m.image;
      document.getElementById('lightbox').style.display = 'flex';
    });
    div.appendChild(im);
  }
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;

  if (isChatCollapsed && m.senderId !== myId) {
    unreadCount += 1;
    const badge = document.getElementById('unread-badge');
    badge.innerText = unreadCount > 99 ? '99+' : String(unreadCount);
    badge.style.display = 'inline-block';
  }
}

document.getElementById('lightbox').addEventListener('click', () => {
  document.getElementById('lightbox').style.display = 'none';
});

// --- WEBRTC VOICE ---
const rtcCfg = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }] };
function updateMicUI() {
  document.getElementById('mic-btn').innerText = isMicOn ? 'ไมค์เปิดอยู่ (ปิด)' : 'เปิดไมค์คุย';
  document.getElementById('mic-btn').classList.toggle('live', isMicOn);
  document.getElementById('mob-mic').innerHTML = isMicOn ? 'ไมค์<br>เปิด' : 'ไมค์<br>ปิด';
  document.getElementById('mob-mic').classList.toggle('live', isMicOn);
  document.getElementById('mic-dot').classList.toggle('off', !isMicOn);
  document.getElementById('mic-text').innerText = isMicOn ? 'กำลังพูด' : 'ไมค์ปิด';
}
async function toggleMic() {
  if (!isMicOn) {
    try {
      localStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      isMicOn = true; updateMicUI();
      if (players[myId]) players[myId].isSpeaking = true;
      socket.emit('speaking', true);
      Object.keys(players).forEach((id) => { if (id !== myId) callPeer(id); });
    } catch (_) { alert('กรุณาเปิดผ่าน HTTPS บน Render และอนุญาตไมโครโฟน'); }
  } else {
    if (localStream) { localStream.getTracks().forEach((t) => t.stop()); localStream = null; }
    isMicOn = false; updateMicUI();
    if (players[myId]) players[myId].isSpeaking = false;
    socket.emit('speaking', false);
  }
}
document.getElementById('mic-btn').addEventListener('click', toggleMic);
document.getElementById('mob-mic').addEventListener('click', toggleMic);

function makePeer(id) {
  if (peers[id]) peers[id].close();
  const pc = new RTCPeerConnection(rtcCfg);
  peers[id] = pc;
  pc.onicecandidate = (e) => { if (e.candidate) socket.emit('voice-ice', { to: id, candidate: e.candidate }); };
  pc.ontrack = (e) => {
    let a = audios[id];
    if (!a) { a = document.createElement('audio'); a.autoplay = true; a.playsInline = true; document.body.appendChild(a); audios[id] = a; }
    a.srcObject = e.streams[0];
  };
  return pc;
}
async function callPeer(id) {
  const pc = makePeer(id);
  if (localStream) localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  socket.emit('voice-offer', { to: id, offer });
}
function clearPeers() {
  Object.values(peers).forEach((pc) => pc.close());
  Object.keys(peers).forEach((k) => delete peers[k]);
  Object.values(audios).forEach((a) => a.remove());
  Object.keys(audios).forEach((k) => delete audios[k]);
}

// --- SOCKET ---
function updateOnline() {
  document.getElementById('online-text').innerText = `${Object.keys(players).length} คน`;
}
socket.on('connect', () => { myId = socket.id; });
socket.on('roomJoined', ({ roomCode, players: list, lanterns: initL, messages }) => {
  currentRoom = roomCode;
  document.getElementById('room-title').innerText = `ROOM: ${roomCode}`;
  clearPeers();
  Object.keys(players).forEach((k) => delete players[k]);
  Object.assign(players, list);
  lanterns.length = 0; lanterns.push(...initL);
  const box = document.getElementById('chat-messages'); box.innerHTML = '';
  messages.forEach(appendMessage);
  updateOnline();
  if (isMicOn) Object.keys(players).forEach((id) => { if (id !== myId) callPeer(id); });
});
socket.on('playerJoined', (p) => { players[p.id] = p; updateOnline(); if (isMicOn) callPeer(p.id); });
socket.on('playerMoved', (p) => { if (players[p.id]) Object.assign(players[p.id], p); });
socket.on('playerSpeaking', ({ id, isSpeaking }) => { if (players[id]) players[id].isSpeaking = isSpeaking; });
socket.on('playerEmote', ({ id, emote, emoteUntil }) => { if (players[id]) { players[id].emote = emote; players[id].emoteUntil = emoteUntil; } });
socket.on('chatMessage', ({ msg, bubble, bubbleUntil, senderId }) => {
  appendMessage(msg);
  if (players[senderId] && bubble) { players[senderId].bubble = bubble; players[senderId].bubbleUntil = bubbleUntil; }
});
socket.on('lanternCreated', (l) => lanterns.push(l));
socket.on('fireworkLaunched', (pos) => spawnFw(pos.x, pos.y, true));
socket.on('playerLeft', (id) => {
  delete players[id]; updateOnline();
  if (peers[id]) { peers[id].close(); delete peers[id]; }
  if (audios[id]) { audios[id].remove(); delete audios[id]; }
});
socket.on('voice-offer', async ({ from, offer }) => {
  const pc = makePeer(from);
  if (localStream) localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));
  await pc.setRemoteDescription(new RTCSessionDescription(offer));
  const ans = await pc.createAnswer(); await pc.setLocalDescription(ans);
  socket.emit('voice-answer', { to: from, answer: ans });
});
socket.on('voice-answer', async ({ from, answer }) => { if (peers[from]) await peers[from].setRemoteDescription(new RTCSessionDescription(answer)); });
socket.on('voice-ice', async ({ from, candidate }) => { if (peers[from]) await peers[from].addIceCandidate(new RTCIceCandidate(candidate)); });

// --- วาดฉากวัดแบบโทนธรรมชาติไม่นีออน ---
function drawTemple(t) {
  const g = ctx.createRadialGradient(0, -120, 80, 0, 0, 1250);
  g.addColorStop(0, '#182b22'); g.addColorStop(1, '#0d1713');
  ctx.fillStyle = g; ctx.fillRect(-MAP_W / 2, -MAP_H / 2, MAP_W, MAP_H);

  ctx.strokeStyle = 'rgba(163, 196, 174, 0.16)'; ctx.lineWidth = 1.4;
  grass.forEach((gt) => {
    const sway = Math.sin(t * 1.8 + gt.x * 0.01) * 2;
    ctx.beginPath(); ctx.moveTo(gt.x, gt.y); ctx.lineTo(gt.x + sway, gt.y - gt.h); ctx.stroke();
  });

  ctx.fillStyle = '#252a28'; ctx.fillRect(-82, -360, 164, 820);
  ctx.beginPath(); ctx.arc(0, 220, 145, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(214, 179, 112, 0.25)'; ctx.lineWidth = 1.5; ctx.stroke();

  ctx.save(); ctx.translate(0, -450);
  ctx.fillStyle = '#1b1d1c'; ctx.strokeStyle = 'rgba(214, 179, 112, 0.5)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.roundRect(-240, -110, 480, 210, 12); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#5c2424'; ctx.beginPath(); ctx.roundRect(-265, -135, 530, 60, 9); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#6e2c2c'; ctx.beginPath(); ctx.roundRect(-210, -166, 420, 44, 9); ctx.fill(); ctx.stroke();
  [-360, 360].forEach((px) => {
    ctx.fillStyle = '#d6cfb8';
    ctx.beginPath(); ctx.moveTo(px - 40, 40); ctx.lineTo(px + 40, 40); ctx.lineTo(px, -132); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#c89d54'; ctx.beginPath(); ctx.arc(px, -135, 7, 0, Math.PI * 2); ctx.fill();
  });
  ctx.restore();
}

function drawHuman(p, t) {
  const swing = p.moving ? Math.sin(p.walkPhase) * 8.5 : 0;
  const isWai = p.emote === 'wai' && Date.now() < p.emoteUntil;
  ctx.save(); ctx.translate(p.x, p.z);

  if (p.isSpeaking) {
    ctx.beginPath(); ctx.arc(0, 0, 32 + Math.sin(t * 7) * 5, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(134, 239, 172, 0.65)'; ctx.lineWidth = 2; ctx.stroke();
    if (p.id === myId) {
      ctx.beginPath(); ctx.arc(0, 0, VOICE_RANGE, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)'; ctx.lineWidth = 1; ctx.stroke();
    }
  }

  ctx.beginPath(); ctx.ellipse(0, 18, 21, 8.5, 0, 0, Math.PI * 2); ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fill();
  ctx.rotate(p.facing + Math.PI / 2);

  ctx.fillStyle = '#141716';
  ctx.beginPath(); ctx.roundRect(-12, -4 + swing * 0.6, 9, 16, 4); ctx.roundRect(3, -4 - swing * 0.6, 9, 16, 4); ctx.fill();

  ctx.fillStyle = p.color;
  if (isWai) {
    ctx.beginPath(); ctx.roundRect(-12, -24, 9, 16, 4); ctx.roundRect(3, -24, 9, 16, 4); ctx.fill();
  } else {
    ctx.beginPath(); ctx.roundRect(-22, -7 - swing * 0.7, 9, 18, 4); ctx.roundRect(13, -7 + swing * 0.7, 9, 18, 4); ctx.fill();
  }

  ctx.beginPath(); ctx.roundRect(-15, -12, 30, 22, 9); ctx.fillStyle = p.color; ctx.fill(); ctx.lineWidth = 1.6; ctx.strokeStyle = 'rgba(243,244,246,0.85)'; ctx.stroke();
  ctx.beginPath(); ctx.arc(0, -14, 12.5, 0, Math.PI * 2); ctx.fillStyle = '#e7c99e'; ctx.fill(); ctx.lineWidth = 1.4; ctx.strokeStyle = '#1b1d1c'; ctx.stroke();
  ctx.beginPath(); ctx.arc(0, -16, 12, Math.PI, Math.PI * 2); ctx.fillStyle = '#232726'; ctx.fill();
  ctx.restore();

  ctx.font = '600 12.5px Segoe UI';
  const nw = ctx.measureText(p.name).width;
  ctx.beginPath(); ctx.roundRect(p.x - nw / 2 - 9, p.z - 55, nw + 18, 20, 6);
  ctx.fillStyle = 'rgba(15,18,17,0.88)'; ctx.fill();
  ctx.strokeStyle = p.isSpeaking ? 'rgba(134,239,172,0.75)' : 'rgba(255,255,255,0.16)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.fillStyle = p.isSpeaking ? '#bbf7d0' : '#f3f4f6'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(p.name, p.x, p.z - 45);

  if (p.bubble && Date.now() < p.bubbleUntil) {
    ctx.font = '500 12.5px Segoe UI';
    const mw = ctx.measureText(p.bubble).width;
    ctx.beginPath(); ctx.roundRect(p.x - mw / 2 - 11, p.z - 85, mw + 22, 24, 8);
    ctx.fillStyle = '#f3f4f6'; ctx.fill(); ctx.fillStyle = '#111413';
    ctx.fillText(p.bubble, p.x, p.z - 73);
  }
}

let t = 0;
function loop() {
  requestAnimationFrame(loop);
  updateMove();
  t += 0.025;

  ctx.fillStyle = '#0c0f0e'; ctx.fillRect(0, 0, width, height);
  ctx.save(); ctx.translate(width / 2 - camera.x, height / 2 - camera.y);
  drawTemple(t);

  for (let i = lanterns.length - 1; i >= 0; i--) {
    const l = lanterns[i];
    l.y += l.vy; l.x += l.drift; l.alpha -= 0.0012;
    ctx.save(); ctx.globalAlpha = Math.max(0, l.alpha);
    ctx.fillStyle = '#c89d54'; ctx.beginPath(); ctx.roundRect(l.x - 10, l.y - 13, 20, 22, 5); ctx.fill();
    ctx.fillStyle = '#f3ead2'; ctx.font = '500 11px Segoe UI'; ctx.textAlign = 'center';
    ctx.fillText(l.wish, l.x, l.y - 20);
    ctx.restore();
    if (l.alpha <= 0) lanterns.splice(i, 1);
  }

  const me = players[myId];
  Object.values(players).sort((a, b) => a.z - b.z).forEach((p) => {
    drawHuman(p, t);
    if (me && p.id !== myId && audios[p.id]) {
      const dist = Math.hypot(me.x - p.x, me.z - p.z);
      audios[p.id].volume = Math.max(0, 1 - dist / VOICE_RANGE);
    }
  });

  for (let i = fireworks.length - 1; i >= 0; i--) {
    const fw = fireworks[i];
    fw.x += fw.vx; fw.y += fw.vy; fw.vy += 0.16;
    ctx.beginPath(); ctx.arc(fw.x, fw.y, 2.8, 0, Math.PI * 2); ctx.fillStyle = `hsla(${fw.hue},65%,72%,0.9)`; ctx.fill();
    if (fw.vy >= 0 || fw.y <= fw.ty) { explodeFw(fw.x, fw.y, fw.hue, fw.boom); fireworks.splice(i, 1); }
  }
  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i];
    s.trail.push({ x: s.x, y: s.y }); if (s.trail.length > 5) s.trail.shift();
    s.x += s.vx; s.y += s.vy; s.vy += 0.065; s.vx *= 0.975; s.vy *= 0.975; s.alpha -= s.decay;
    if (s.trail.length > 1) {
      ctx.beginPath(); ctx.moveTo(s.trail[0].x, s.trail[0].y);
      for (let j = 1; j < s.trail.length; j++) ctx.lineTo(s.trail[j].x, s.trail[j].y);
      ctx.strokeStyle = `hsla(${s.hue},60%,68%,${s.alpha})`; ctx.lineWidth = 1.8; ctx.stroke();
    }
    if (s.alpha <= 0) sparks.splice(i, 1);
  }
  ctx.restore();
}
loop();

// --- LOBBY EVENTS ---
document.querySelectorAll('.swatch').forEach((el) => {
  el.addEventListener('click', () => {
    document.querySelectorAll('.swatch').forEach((s) => s.classList.remove('active'));
    el.classList.add('active'); myColor = el.dataset.c;
  });
});

document.getElementById('gen-room-btn').addEventListener('click', () => {
  document.getElementById('lobby-room').value = `VIP${Math.floor(1000 + Math.random() * 9000)}`;
});

document.getElementById('enter-btn').addEventListener('click', () => {
  const n = document.getElementById('lobby-name').value.trim();
  const r = document.getElementById('lobby-room').value.trim() || 'MAIN';
  if (n) myName = n;
  socket.emit('joinRoom', { name: myName, color: myColor, roomCode: r });
  document.getElementById('lobby-modal').style.display = 'none';
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
});

document.getElementById('switch-room-btn').addEventListener('click', () => {
  document.getElementById('lobby-room').value = currentRoom;
  document.getElementById('lobby-modal').style.display = 'flex';
  drawLobbyBg();
});

document.getElementById('copy-room-btn').addEventListener('click', () => {
  navigator.clipboard?.writeText(currentRoom);
  alert(`คัดลอกรหัสห้อง ${currentRoom} แล้ว`);
});

setInterval(() => {
  const diff = new Date('January 1, 2027 00:00:00') - new Date();
  if (diff <= 0) { document.getElementById('countdown').innerText = 'สวัสดีปีใหม่ 2027'; return; }
  const h = Math.floor(diff / 3600000), m = Math.floor((diff % 3600000) / 60000), s = Math.floor((diff % 60000) / 1000);
  document.getElementById('countdown').innerText = `อีก ${h} ชม. ${m} นาที ${s} วินาที`;
}, 1000);

window.addEventListener('resize', () => {
  width = canvas.width = lobbyCanvas.width = window.innerWidth;
  height = canvas.height = lobbyCanvas.height = window.innerHeight;
});
