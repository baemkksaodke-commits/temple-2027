const socket = io();
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
const miniCanvas = document.getElementById('minimap');
const mctx = miniCanvas.getContext('2d');

let width = canvas.width = window.innerWidth;
let height = canvas.height = window.innerHeight;

let myId = null;
let myName = 'Player';
let myColor = '#4d88a8';
let localStream = null;
let isMicOn = false;
let sfxOn = true;

const players = {};
const lanterns = [];
const peers = {};
const audios = {};
const camera = { x: 0, y: 210 };
const MAP_W = 2200;
const MAP_H = 1700;
const VOICE_RANGE = 440;

let actx = null;
let micAnalyser = null;
let micData = null;
let micMeterTimer = null;
let lastSentTalk = 0;
let lastSentTalkAt = 0;

function ensureAudioCtx() {
  if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
  if (actx.state === 'suspended') actx.resume();
  return actx;
}

function boomSound() {
  if (!sfxOn) return;
  try {
    const ctxAudio = ensureAudioCtx();
    const len = Math.floor(ctxAudio.sampleRate * 0.42);
    const buf = ctxAudio.createBuffer(1, len, ctxAudio.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctxAudio.sampleRate * 0.13));
    const src = ctxAudio.createBufferSource();
    src.buffer = buf;
    const flt = ctxAudio.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(620, ctxAudio.currentTime);
    flt.frequency.exponentialRampToValueAtTime(85, ctxAudio.currentTime + 0.42);
    const g = ctxAudio.createGain();
    g.gain.setValueAtTime(0.16, ctxAudio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctxAudio.currentTime + 0.42);
    src.connect(flt); flt.connect(g); g.connect(ctxAudio.destination);
    src.start();
  } catch (_) {}
}

function startLipSync(stream) {
  stopLipSync();
  try {
    const ctxAudio = ensureAudioCtx();
    const source = ctxAudio.createMediaStreamSource(stream);
    micAnalyser = ctxAudio.createAnalyser();
    micAnalyser.fftSize = 256;
    micAnalyser.smoothingTimeConstant = 0.65;
    source.connect(micAnalyser);
    micData = new Uint8Array(micAnalyser.frequencyBinCount);

    micMeterTimer = setInterval(() => {
      if (!isMicOn || !micAnalyser || !micData) return;
      micAnalyser.getByteFrequencyData(micData);
      let sum = 0;
      for (let i = 2; i < 28; i++) sum += micData[i];
      const level = Math.min(1, (sum / 26) / 88);
      const me = players[myId];
      if (me) {
        me.talkLevel = level;
        me.isSpeaking = level > 0.08;
      }
      if (Math.abs(level - lastSentTalk) > 0.09 || Date.now() - lastSentTalkAt > 120) {
        lastSentTalk = level;
        lastSentTalkAt = Date.now();
        socket.emit('speaking', { isSpeaking: level > 0.08, talkLevel: Number(level.toFixed(2)) });
      }
    }, 65);
  } catch (_) {}
}

function stopLipSync() {
  clearInterval(micMeterTimer);
  micMeterTimer = null;
  micAnalyser = null;
  micData = null;
  const me = players[myId];
  if (me) { me.talkLevel = 0; me.isSpeaking = false; }
}

document.getElementById('sfx-btn').addEventListener('click', (e) => {
  sfxOn = !sfxOn;
  e.target.innerText = sfxOn ? 'เสียง: เปิด' : 'เสียง: ปิด';
});

const fireworks = [];
const sparks = [];
const grassTufts = Array.from({ length: 420 }, () => ({
  x: (Math.random() - 0.5) * (MAP_W - 140),
  y: (Math.random() - 0.5) * (MAP_H - 140),
  h: 7 + Math.random() * 7
}));
const hues = [40, 48, 348, 198, 152, 26];

function spawnFirework(tx, ty, play = true) {
  const sx = tx + (Math.random() - 0.5) * 160;
  const sy = ty + 420;
  const hue = hues[Math.floor(Math.random() * hues.length)];
  fireworks.push({ x: sx, y: sy, ty, vx: (tx - sx) * 0.03, vy: -10.5 - Math.random() * 2.4, hue, play });
}

function explode(x, y, hue, play) {
  if (play) boomSound();
  for (let i = 0; i < 88; i++) {
    const a = (Math.PI * 2 / 88) * i + (Math.random() - 0.5) * 0.2;
    const sp = Math.random() * 5.8 + 1.3;
    sparks.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, hue, alpha: 0.92, decay: 0.013 + Math.random() * 0.01, trail: [] });
  }
}

setInterval(() => spawnFirework((Math.random() - 0.5) * 1400, (Math.random() - 0.5) * 900, false), 1550);

function launchMyFirework() {
  const me = players[myId];
  socket.emit('launchFirework', { x: me ? me.x + (Math.random() - 0.5) * 180 : 0, y: me ? me.z - 170 : -140 });
}

document.getElementById('fw-btn').addEventListener('click', launchMyFirework);
document.getElementById('mob-fw').addEventListener('click', launchMyFirework);
document.getElementById('wai-btn').addEventListener('click', () => socket.emit('emote', 'wai'));

function makeWish() {
  const text = document.getElementById('chat-input').value.trim() || 'ขอให้ปี 2027 โชคดีทั้งปี';
  socket.emit('makeWish', text);
  socket.emit('emote', 'wai');
  document.getElementById('chat-input').value = '';
}
document.getElementById('wish-btn').addEventListener('click', makeWish);
document.getElementById('mob-wish').addEventListener('click', makeWish);

const keys = {};
const joy = { x: 0, y: 0 };
window.addEventListener('keydown', (e) => {
  if (document.activeElement.tagName === 'INPUT') return;
  keys[e.key.toLowerCase()] = true;
  if (e.code === 'Space') { e.preventDefault(); launchMyFirework(); }
});
window.addEventListener('keyup', (e) => keys[e.key.toLowerCase()] = false);

const joyBase = document.getElementById('joy-base');
const joyStick = document.getElementById('joy-stick');
let joyActive = false;
function setJoy(cx, cy) {
  const r = joyBase.getBoundingClientRect();
  let dx = cx - (r.left + r.width / 2), dy = cy - (r.top + r.height / 2);
  const max = 40, d = Math.hypot(dx, dy);
  if (d > max) { dx = (dx / d) * max; dy = (dy / d) * max; }
  joyStick.style.transform = `translate(${dx}px,${dy}px)`;
  joy.x = dx / max; joy.y = dy / max;
}
joyBase.addEventListener('touchstart', (e) => { e.preventDefault(); joyActive = true; setJoy(e.touches[0].clientX, e.touches[0].clientY); }, { passive: false });
joyBase.addEventListener('touchmove', (e) => { e.preventDefault(); if (joyActive) setJoy(e.touches[0].clientX, e.touches[0].clientY); }, { passive: false });
const resetJoy = () => { joyActive = false; joyStick.style.transform = 'translate(0,0)'; joy.x = 0; joy.y = 0; };
joyBase.addEventListener('touchend', resetJoy); joyBase.addEventListener('touchcancel', resetJoy);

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
    me.walkPhase += 0.25;
    me.moving = true;
    socket.emit('move', { x: me.x, z: me.z, facing: me.facing, walkPhase: me.walkPhase, moving: true });
  } else if (me.moving) {
    me.moving = false;
    socket.emit('move', { x: me.x, z: me.z, facing: me.facing, walkPhase: me.walkPhase, moving: false });
  }
  camera.x += (me.x - camera.x) * 0.12;
  camera.y += (me.z - camera.y) * 0.12;
}

const chatInput = document.getElementById('chat-input');
function sendChat() {
  const t = chatInput.value.trim();
  if (!t) return;
  socket.emit('chat', t);
  chatInput.value = '';
}
document.getElementById('send-btn').addEventListener('click', sendChat);
chatInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendChat(); });

const rtcCfg = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }] };
function updateMicUI() {
  document.getElementById('mic-btn').innerText = isMicOn ? 'ไมค์เปิดอยู่ (ปิด)' : 'เปิดไมค์คุย';
  document.getElementById('mic-btn').classList.toggle('mic-live', isMicOn);
  document.getElementById('mob-mic').innerHTML = isMicOn ? 'ไมค์<br>เปิด' : 'ไมค์<br>ปิด';
  document.getElementById('mob-mic').classList.toggle('mic-live', isMicOn);
  document.getElementById('mic-dot').classList.toggle('off', !isMicOn);
  document.getElementById('mic-label').innerText = isMicOn ? 'กำลังพูด' : 'ไมค์ปิด';
}

async function toggleMic() {
  if (!isMicOn) {
    try {
      localStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      isMicOn = true;
      updateMicUI();
      startLipSync(localStream);
      Object.keys(players).forEach((id) => { if (id !== myId) callPeer(id); });
    } catch (_) { alert('กรุณาเปิดผ่าน HTTPS บน Render และอนุญาตไมโครโฟน'); }
  } else {
    stopLipSync();
    if (localStream) { localStream.getTracks().forEach((t) => t.stop()); localStream = null; }
    isMicOn = false;
    updateMicUI();
    socket.emit('speaking', { isSpeaking: false, talkLevel: 0 });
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

function ensureMeFallback() {
  if (!myId) return;
  if (!players[myId]) {
    players[myId] = {
      id: myId,
      name: myName,
      color: myColor,
      x: 0,
      z: 220,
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
  } else {
    players[myId].name = myName;
    players[myId].color = myColor;
  }
  renderRoster();
}

function renderRoster() {
  const me = players[myId];
  const list = Object.values(players).map((p) => {
    const dist = me ? Math.round(Math.hypot(me.x - p.x, me.z - p.z) / 10) : 0;
    return `<div class="p-item"><span>${p.name}${p.id === myId ? ' (คุณ)' : ''}</span><span class="${p.isSpeaking ? 'p-speak' : ''}">${p.isSpeaking ? 'พูดอยู่' : dist + 'm'}</span></div>`;
  }).join('');
  document.getElementById('player-list').innerHTML = list;
  document.getElementById('count-label').innerText = `${Object.keys(players).length} คน`;
}

socket.on('connect', () => {
  myId = socket.id;
  ensureMeFallback();
});
socket.on('initState', ({ players: list, lanterns: initLanterns }) => {
  Object.keys(players).forEach((k) => delete players[k]);
  if (list) Object.assign(players, list);
  lanterns.length = 0;
  if (Array.isArray(initLanterns)) lanterns.push(...initLanterns);
  ensureMeFallback();
});
socket.on('newPlayer', (p) => { players[p.id] = p; renderRoster(); if (isMicOn) callPeer(p.id); });
socket.on('playerUpdated', (p) => { if (players[p.id]) Object.assign(players[p.id], p); renderRoster(); });
socket.on('playerMoved', (p) => { if (players[p.id]) Object.assign(players[p.id], p); });
socket.on('playerSpeaking', (payload) => {
  const p = players[payload.id];
  if (!p) return;
  if (typeof payload === 'boolean') {
    p.isSpeaking = payload;
    p.talkLevel = payload ? 0.65 : 0;
  } else {
    p.isSpeaking = Boolean(payload.isSpeaking);
    p.talkLevel = payload.talkLevel ?? (p.isSpeaking ? 0.55 : 0);
  }
  renderRoster();
});
socket.on('playerEmote', ({ id, emote, emoteUntil }) => { if (players[id]) { players[id].emote = emote; players[id].emoteUntil = emoteUntil; } });
socket.on('playerChat', ({ id, msg, chatTime }) => { if (players[id]) { players[id].chatMsg = msg; players[id].chatTime = chatTime; } });
socket.on('lanternCreated', (l) => lanterns.push(l));
socket.on('fireworkLaunched', (pos) => spawnFirework(pos.x, pos.y, true));
socket.on('fortuneResult', ({ fortune, wish }) => {
  const el = document.getElementById('fortune-toast');
  el.innerHTML = `<strong>ปล่อยโคมคำอธิษฐาน:</strong> "${wish}"<br><span style="color:#f7e4b2;font-size:.84rem">คำทำนาย: ${fortune}</span>`;
  el.style.display = 'block';
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.style.display = 'none'; }, 5500);
});
socket.on('playerDisconnected', (id) => {
  delete players[id]; renderRoster();
  if (peers[id]) { peers[id].close(); delete peers[id]; }
  if (audios[id]) { audios[id].remove(); delete audios[id]; }
});
socket.on('voice-offer', async ({ from, offer }) => {
  const pc = makePeer(from);
  if (localStream) localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));
  await pc.setRemoteDescription(new RTCSessionDescription(offer));
  const ans = await pc.createAnswer();
  await pc.setLocalDescription(ans);
  socket.emit('voice-answer', { to: from, answer: ans });
});
socket.on('voice-answer', async ({ from, answer }) => { if (peers[from]) await peers[from].setRemoteDescription(new RTCSessionDescription(answer)); });
socket.on('voice-ice', async ({ from, candidate }) => { if (peers[from]) await peers[from].addIceCandidate(new RTCIceCandidate(candidate)); });

function drawTemple(t) {
  const g = ctx.createRadialGradient(0, -120, 80, 0, 0, 1250);
  g.addColorStop(0, '#1b3d2d');
  g.addColorStop(1, '#0c1c15');
  ctx.fillStyle = g;
  ctx.fillRect(-MAP_W / 2, -MAP_H / 2, MAP_W, MAP_H);

  ctx.strokeStyle = 'rgba(195, 224, 202, 0.2)';
  ctx.lineWidth = 1.5;
  grassTufts.forEach((gt) => {
    const sway = Math.sin(t * 1.9 + gt.x * 0.01) * 2.4;
    ctx.beginPath(); ctx.moveTo(gt.x, gt.y); ctx.lineTo(gt.x + sway, gt.y - gt.h); ctx.stroke();
  });

  ctx.fillStyle = '#262b2d';
  ctx.fillRect(-85, -360, 170, 820);
  ctx.beginPath(); ctx.arc(0, 220, 150, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(229, 184, 92, 0.34)'; ctx.lineWidth = 1.8; ctx.stroke();

  ctx.save();
  ctx.translate(0, -450);
  ctx.fillStyle = '#211c26'; ctx.strokeStyle = 'rgba(229, 184, 92, 0.65)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.roundRect(-240, -110, 480, 210, 14); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#6d2332';
  ctx.beginPath(); ctx.roundRect(-265, -135, 530, 62, 10); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#842b3c';
  ctx.beginPath(); ctx.roundRect(-210, -168, 420, 46, 10); ctx.fill(); ctx.stroke();
  [-360, 360].forEach((px) => {
    ctx.fillStyle = '#e9dfc8';
    ctx.beginPath(); ctx.moveTo(px - 42, 40); ctx.lineTo(px + 42, 40); ctx.lineTo(px, -135); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#e5b85c';
    ctx.beginPath(); ctx.arc(px, -138, 8.5, 0, Math.PI * 2); ctx.fill();
  });
  ctx.restore();

  ctx.fillStyle = '#3b2016'; ctx.strokeStyle = 'rgba(229, 184, 92, 0.6)'; ctx.lineWidth = 1.8;
  ctx.beginPath(); ctx.roundRect(-75, -245, 150, 42, 8); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#f7e4b2'; ctx.font = '600 12px Prompt, Segoe UI'; ctx.textAlign = 'center';
  ctx.fillText('ลานไหว้ขอพร', 0, -220);
}

function drawHuman(p, t) {
  const swing = p.moving ? Math.sin(p.walkPhase) * 9.5 : Math.sin(t * 2.1 + p.x) * 1.1;
  const isWai = p.emote === 'wai' && Date.now() < p.emoteUntil;
  const rawTalk = p.isSpeaking ? Math.max(0.16, p.talkLevel || (0.35 + Math.sin(t * 18) * 0.25)) : 0;
  p._smoothTalk = (p._smoothTalk || 0) + (rawTalk - (p._smoothTalk || 0)) * 0.35;
  const talk = p._smoothTalk;
  const headNod = talk * 2.4 + (p.moving ? Math.sin(p.walkPhase * 2) * 1.1 : 0);

  ctx.save();
  ctx.translate(p.x, p.z);

  if (p.isSpeaking) {
    const r = 33 + talk * 13 + Math.sin(t * 8) * 2.5;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(134, 239, 172, ${0.42 + talk * 0.35})`;
    ctx.lineWidth = 2; ctx.stroke();
    if (p.id === myId) {
      ctx.beginPath(); ctx.arc(0, 0, VOICE_RANGE, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(247, 228, 178, 0.12)'; ctx.lineWidth = 1.2; ctx.stroke();
    }
  }

  ctx.beginPath(); ctx.ellipse(0, 19, 22, 9, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,0.42)'; ctx.fill();

  ctx.rotate(p.facing + Math.PI / 2);

  ctx.fillStyle = '#1b1d2b';
  ctx.beginPath();
  ctx.roundRect(-12, -3 + swing * 0.65, 9.5, 16.5, 4.5);
  ctx.roundRect(2.5, -3 - swing * 0.65, 9.5, 16.5, 4.5);
  ctx.fill();

  const sashWave = Math.sin(t * 4.5 + p.walkPhase) * 3.5;
  ctx.strokeStyle = 'rgba(247, 228, 178, 0.72)';
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(-11, -6);
  ctx.quadraticCurveTo(-18, 8, -14 + sashWave, 20);
  ctx.stroke();

  ctx.fillStyle = p.color;
  if (isWai) {
    ctx.beginPath(); ctx.roundRect(-12, -25, 9.5, 16.5, 4.5); ctx.roundRect(2.5, -25, 9.5, 16.5, 4.5); ctx.fill();
  } else {
    ctx.beginPath();
    ctx.roundRect(-23, -7 - swing * 0.72, 9.5, 18.5, 4.5);
    ctx.roundRect(13.5, -7 + swing * 0.72, 9.5, 18.5, 4.5);
    ctx.fill();
  }

  ctx.beginPath(); ctx.roundRect(-15.5, -12, 31, 22.5, 10);
  ctx.fillStyle = p.color; ctx.fill();
  ctx.lineWidth = 1.7; ctx.strokeStyle = 'rgba(248, 243, 232, 0.85)'; ctx.stroke();

  ctx.save();
  ctx.translate(0, -14 + headNod * 0.35);

  ctx.beginPath(); ctx.arc(0, 0, 13.5, 0, Math.PI * 2);
  ctx.fillStyle = '#f2cfa0'; ctx.fill();
  ctx.lineWidth = 1.5; ctx.strokeStyle = '#251a2d'; ctx.stroke();

  ctx.fillStyle = 'rgba(216, 98, 118, 0.28)';
  ctx.beginPath(); ctx.arc(-8.5, 2.5, 2.6, 0, Math.PI * 2); ctx.arc(8.5, 2.5, 2.6, 0, Math.PI * 2); ctx.fill();

  ctx.fillStyle = '#1b1626';
  ctx.beginPath(); ctx.arc(-5.2, -1.5, 2.1, 0, Math.PI * 2); ctx.arc(5.2, -1.5, 2.1, 0, Math.PI * 2); ctx.fill();

  if (talk > 0.04) {
    const mouthOpen = 1.4 + talk * 4.4;
    const mouthW = 3.2 + talk * 2.2;
    ctx.beginPath();
    ctx.ellipse(0, 5.2, mouthW, mouthOpen, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#6b1d2f';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#f7e4b2';
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(0, 4.4, 3.2, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.strokeStyle = '#4a252a';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  ctx.beginPath(); ctx.arc(0, -2.5, 13, Math.PI, Math.PI * 2);
  ctx.fillStyle = '#231d30'; ctx.fill();

  ctx.beginPath();
  ctx.moveTo(-7, -9); ctx.lineTo(7, -9); ctx.lineTo(0, -25); ctx.closePath();
  ctx.fillStyle = '#e5b85c'; ctx.fill();
  ctx.beginPath(); ctx.arc(0, -26, 2.8, 0, Math.PI * 2); ctx.fillStyle = '#f8f3e8'; ctx.fill();

  ctx.restore();
  ctx.restore();

  ctx.font = '600 13px Prompt, Segoe UI';
  const nw = ctx.measureText(p.name).width;
  ctx.beginPath(); ctx.roundRect(p.x - nw / 2 - 9, p.z - 58, nw + 18, 21, 6);
  ctx.fillStyle = 'rgba(13,13,29,0.88)'; ctx.fill();
  ctx.strokeStyle = p.isSpeaking ? 'rgba(134,239,172,0.75)' : 'rgba(229,184,92,0.35)';
  ctx.lineWidth = 1; ctx.stroke();
  ctx.fillStyle = p.isSpeaking ? '#86efac' : '#f8f3e8';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(p.name, p.x, p.z - 47.5);

  if (p.chatMsg && Date.now() < p.chatTime) {
    ctx.font = '600 13px Prompt, Segoe UI';
    const mw = ctx.measureText(p.chatMsg).width;
    ctx.beginPath(); ctx.roundRect(p.x - mw / 2 - 12, p.z - 90, mw + 24, 26, 9);
    ctx.fillStyle = '#f8f3e8'; ctx.fill();
    ctx.fillStyle = '#1b1626';
    ctx.fillText(p.chatMsg, p.x, p.z - 77);
  }
}

function drawMinimap() {
  mctx.clearRect(0, 0, miniCanvas.width, miniCanvas.height);
  mctx.fillStyle = '#10241b';
  mctx.fillRect(0, 0, miniCanvas.width, miniCanvas.height);
  Object.values(players).forEach((p) => {
    const mx = ((p.x + MAP_W / 2) / MAP_W) * miniCanvas.width;
    const my = ((p.z + MAP_H / 2) / MAP_H) * miniCanvas.height;
    mctx.fillStyle = p.id === myId ? '#e5b85c' : p.color;
    mctx.beginPath(); mctx.arc(mx, my, p.id === myId ? 4 : 3, 0, Math.PI * 2); mctx.fill();
  });
}

let t = 0;
function loop() {
  requestAnimationFrame(loop);
  updateMove();
  t += 0.025;

  ctx.fillStyle = '#0d0d1d';
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  ctx.translate(width / 2 - camera.x, height / 2 - camera.y);
  drawTemple(t);

  for (let i = lanterns.length - 1; i >= 0; i--) {
    const l = lanterns[i];
    l.y += l.vy; l.x += l.drift; l.alpha -= 0.0012;
    ctx.save(); ctx.globalAlpha = Math.max(0, l.alpha);
    ctx.fillStyle = '#d98a36'; ctx.beginPath(); ctx.roundRect(l.x - 11, l.y - 14, 22, 24, 6); ctx.fill();
    ctx.fillStyle = '#f7e4b2'; ctx.font = '600 11px Prompt, Segoe UI'; ctx.textAlign = 'center';
    ctx.fillText(l.wish, l.x, l.y - 22);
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
    ctx.beginPath(); ctx.arc(fw.x, fw.y, 3, 0, Math.PI * 2);
    ctx.fillStyle = `hsla(${fw.hue},72%,72%,0.92)`; ctx.fill();
    if (fw.vy >= 0 || fw.y <= fw.ty) { explode(fw.x, fw.y, fw.hue, fw.play); fireworks.splice(i, 1); }
  }

  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i];
    s.trail.push({ x: s.x, y: s.y }); if (s.trail.length > 6) s.trail.shift();
    s.x += s.vx; s.y += s.vy; s.vy += 0.065; s.vx *= 0.975; s.vy *= 0.975; s.alpha -= s.decay;
    if (s.trail.length > 1) {
      ctx.beginPath(); ctx.moveTo(s.trail[0].x, s.trail[0].y);
      for (let j = 1; j < s.trail.length; j++) ctx.lineTo(s.trail[j].x, s.trail[j].y);
      ctx.strokeStyle = `hsla(${s.hue},68%,68%,${s.alpha})`; ctx.lineWidth = 2; ctx.stroke();
    }
    if (s.alpha <= 0) sparks.splice(i, 1);
  }

  ctx.restore();
  drawMinimap();
}
loop();

document.querySelectorAll('.swatch').forEach((el) => {
  el.addEventListener('click', () => {
    document.querySelectorAll('.swatch').forEach((s) => s.classList.remove('active'));
    el.classList.add('active');
    myColor = el.dataset.c;
  });
});

document.getElementById('join-btn').addEventListener('click', () => {
  const val = document.getElementById('name-input').value.trim();
  if (val) myName = val;
  ensureMeFallback();
  socket.emit('setProfile', { name: myName, color: myColor });
  document.getElementById('login-modal').style.display = 'none';
  ensureAudioCtx();
});

setInterval(() => {
  const diff = new Date('January 1, 2027 00:00:00') - new Date();
  if (diff <= 0) { document.getElementById('countdown').innerText = 'สวัสดีปีใหม่ 2027!'; return; }
  const h = Math.floor(diff / 3600000);
  const m = Math.floor((diff % 3600000) / 60000);
  const s = Math.floor((diff % 60000) / 1000);
  document.getElementById('countdown').innerText = `อีก ${h} ชม. ${m} นาที ${s} วินาที`;
}, 1000);

window.addEventListener('resize', () => {
  width = canvas.width = window.innerWidth;
  height = canvas.height = window.innerHeight;
});
