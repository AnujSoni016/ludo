/* Ludo UI: board drawing, animation, input, sound, saving. Rules live in engine.js. */
{
  'use strict';
  const L = window.Ludo;
  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cap = (s) => s[0].toUpperCase() + s.slice(1);

  const SAVE_KEY = 'ludo.save.v1', SETUP_KEY = 'ludo.setup.v1', MUTE_KEY = 'ludo.muted';
  const STEP_MS = 180, CPU_ROLL_MS = 700, CPU_MOVE_MS = 450, AUTO_MOVE_MS = 400;
  const HEX = { red: '#e5383b', green: '#2fa84f', yellow: '#f6c514', blue: '#2a7de1' };
  const isTouch = matchMedia('(hover: none)').matches;
  const ARTIFACT_URL = 'https://claude.ai/artifact/5Z7jQ2jFxo7Q9PXzcgEdC1';
  const OPP = { red: 'yellow', yellow: 'red', green: 'blue', blue: 'green' };
  const randId = (n) => { const a = 'abcdefghjkmnpqrstuvwxyz23456789'; let s = ''; for (let i = 0; i < n; i++) s += a[Math.floor(Math.random() * a.length)]; return s; };
  const myId = (() => {
    try { let v = localStorage.getItem('ludo.netid'); if (!v) { v = randId(12); localStorage.setItem('ludo.netid', v); } return v; } catch (e) { return randId(12); }
  })();
  const hashCode = () => (location.hash.match(/^#g-([a-z0-9]{6})$/) || [])[1] || null;

  /* ---------- Board geometry (cell units, 15 x 15) ---------- */
  const TRACK = (() => {
    const t = [];
    for (let c = 1; c <= 5; c++) t.push([6, c]);
    for (let r = 5; r >= 0; r--) t.push([r, 6]);
    t.push([0, 7]);
    for (let r = 0; r <= 5; r++) t.push([r, 8]);
    for (let c = 9; c <= 14; c++) t.push([6, c]);
    t.push([7, 14]);
    for (let c = 14; c >= 9; c--) t.push([8, c]);
    for (let r = 9; r <= 14; r++) t.push([r, 8]);
    t.push([14, 7]);
    for (let r = 14; r >= 9; r--) t.push([r, 6]);
    for (let c = 5; c >= 0; c--) t.push([8, c]);
    t.push([7, 0], [6, 0]);
    return t;
  })();
  const HOMECOL = { red: (k) => [7, k], green: (k) => [k, 7], yellow: (k) => [7, 14 - k], blue: (k) => [14 - k, 7] };
  const YARD = { red: [0, 0], green: [0, 9], yellow: [9, 9], blue: [9, 0] };
  const SPOTS = [[2, 2], [2, 4], [4, 2], [4, 4]];
  const FINISH_AT = { red: [7.5, 6.62], green: [6.62, 7.5], yellow: [7.5, 8.38], blue: [8.38, 7.5] };

  /** Centre point [y, x] of a token in cell units. */
  function spot(color, p, i) {
    if (p === L.HOME) { const [oy, ox] = YARD[color]; return [oy + SPOTS[i][0], ox + SPOTS[i][1]]; }
    if (p <= L.LAST_TRACK) { const [r, c] = TRACK[L.trackIndex(color, p)]; return [r + 0.5, c + 0.5]; }
    if (p < L.FINISH) { const [r, c] = HOMECOL[color](p - L.LAST_TRACK); return [r + 0.5, c + 0.5]; }
    return FINISH_AT[color];
  }

  function star(cx, cy, R, r) {
    let d = '';
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + k * Math.PI / 5, rr = k % 2 ? r : R;
      d += (k ? 'L' : 'M') + (cx + rr * Math.cos(a)).toFixed(3) + ' ' + (cy + rr * Math.sin(a)).toFixed(3);
    }
    return d + 'Z';
  }

  function drawBoard() {
    const line = '#c3d1d7', sw = 0.04;
    const cell = (r, c, fill) => `<rect x="${c}" y="${r}" width="1" height="1" fill="${fill}" stroke="${line}" stroke-width="${sw}"/>`;
    let h = '<rect width="15" height="15" fill="#fff"/>';
    TRACK.forEach(([r, c]) => { h += cell(r, c, '#fff'); });
    for (const color of L.COLORS) {
      for (let k = 1; k <= 5; k++) { const [r, c] = HOMECOL[color](k); h += cell(r, c, HEX[color]); }
      const [sr, sc] = TRACK[L.START[color]];
      h += cell(sr, sc, HEX[color]);
      h += `<path d="${star(sc + 0.5, sr + 0.5, 0.36, 0.15)}" fill="#fff"/>`;
      // arrow on the square where this colour turns into its home column
      const [ar, ac] = TRACK[L.trackIndex(color, L.LAST_TRACK)];
      const rot = { red: 0, green: 90, yellow: 180, blue: 270 }[color];
      h += `<path d="M-.28 -.12h.26v-.16l.3 .28-.3 .28v-.16h-.26z" fill="${HEX[color]}" transform="translate(${ac + 0.5} ${ar + 0.5}) rotate(${rot})"/>`;
      // yard
      const [oy, ox] = YARD[color];
      h += `<rect x="${ox}" y="${oy}" width="6" height="6" fill="${HEX[color]}"/>`;
      h += `<rect x="${ox + 0.5}" y="${oy + 0.5}" width="5" height="5" rx=".5" fill="#fff"/>`;
      SPOTS.forEach(([y, x]) => { h += `<circle cx="${ox + x}" cy="${oy + y}" r=".62" fill="${HEX[color]}" fill-opacity=".2" stroke="${HEX[color]}" stroke-width=".07"/>`; });
    }
    for (const i of L.SAFE) {
      if (Object.values(L.START).includes(i)) continue;
      const [r, c] = TRACK[i];
      h += `<path d="${star(c + 0.5, r + 0.5, 0.38, 0.16)}" fill="#9fb3bb"/>`;
    }
    h += `<polygon points="6,6 6,9 7.5,7.5" fill="${HEX.red}"/><polygon points="6,6 9,6 7.5,7.5" fill="${HEX.green}"/>`;
    h += `<polygon points="9,6 9,9 7.5,7.5" fill="${HEX.yellow}"/><polygon points="6,9 9,9 7.5,7.5" fill="${HEX.blue}"/>`;
    h += `<rect x="6" y="6" width="3" height="3" fill="none" stroke="${line}" stroke-width="${sw}"/>`;
    h += '<rect x="0" y="0" width="15" height="15" fill="none" stroke="#c3d1d7" stroke-width=".08"/>';
    $('boardSvg').innerHTML = h;
  }

  /* ---------- Sound (Web Audio, no files) ---------- */
  const Sfx = (() => {
    let ctx = null, muted = false;
    try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch (e) { /* storage unavailable */ }
    function ac() {
      try {
        if (!ctx) { const C = window.AudioContext || window.webkitAudioContext; if (!C) return null; ctx = new C(); }
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
        return ctx;
      } catch (e) { return null; }
    }
    function tone(f, d, o = {}) {
      if (muted) return; const c = ac(); if (!c || c.state !== 'running') return;
      const t = c.currentTime + (o.at || 0), osc = c.createOscillator(), g = c.createGain();
      osc.type = o.type || 'sine'; osc.frequency.setValueAtTime(f, t);
      if (o.slide) osc.frequency.exponentialRampToValueAtTime(o.slide, t + d);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(o.vol || 0.12, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      osc.connect(g).connect(c.destination); osc.start(t); osc.stop(t + d + 0.03);
    }
    function noise(d, vol, at, freq) {
      if (muted) return; const c = ac(); if (!c || c.state !== 'running') return;
      const t = c.currentTime + at, len = Math.floor(c.sampleRate * d), buf = c.createBuffer(1, len, c.sampleRate), data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const src = c.createBufferSource(), bp = c.createBiquadFilter(), g = c.createGain();
      src.buffer = buf; bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = 1.2; g.gain.value = vol;
      src.connect(bp).connect(g).connect(c.destination); src.start(t);
    }
    return {
      get muted() { return muted; },
      setMuted(v) { muted = v; try { localStorage.setItem(MUTE_KEY, v ? '1' : '0'); } catch (e) { /* ignore */ } if (!v) ac(); },
      unlock() { if (!muted) ac(); },
      roll() { for (let i = 0; i < 7; i++) noise(0.04, 0.5, i * 0.07, 1500 + Math.random() * 2000); },
      step(k) { tone(480 + k * 8, 0.07, { type: 'triangle', vol: 0.1 }); },
      out() { tone(392, 0.12, { type: 'square', vol: 0.05 }); tone(587, 0.18, { type: 'square', vol: 0.05, at: 0.1 }); },
      six() { [523, 659, 784].forEach((f, i) => tone(f, 0.14, { type: 'triangle', vol: 0.12, at: i * 0.07 })); },
      capture() { tone(760, 0.45, { type: 'sawtooth', vol: 0.07, slide: 110 }); noise(0.2, 0.4, 0, 500); },
      home() { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.2, { vol: 0.15, at: i * 0.08 })); },
      bad() { tone(240, 0.5, { type: 'square', vol: 0.06, slide: 90 }); },
      msg() { tone(880, 0.09, { vol: 0.08 }); tone(1175, 0.12, { vol: 0.08, at: 0.09 }); },
      nomove() { tone(330, 0.18, { type: 'triangle', vol: 0.08, slide: 260 }); },
      win() {
        [[523, 0], [659, 0.15], [784, 0.3], [1047, 0.45], [784, 0.65], [1047, 0.8]].forEach(([f, at]) => {
          tone(f, 0.3, { type: 'triangle', vol: 0.14, at }); tone(f / 2, 0.3, { vol: 0.06, at });
        });
      },
    };
  })();

  /* ---------- State ---------- */
  let state = null;
  let busy = false, paused = false, timer = null, gen = 0;
  let els = [];      // els[player][token] -> DOM node
  let pos = [];      // pos[player][token] -> [y, x] last laid-out position
  const hot = window.claude && window.claude.hot;

  const cur = () => state.players[state.current];
  const overlayOpen = () => !$('setup').hidden || !$('pause').hidden || !$('winner').hidden || !$('lobby').hidden;

  function save() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { /* private mode etc. */ }
    publish();
  }

  /* ---------- Online play (two devices) ----------
   * Each device shares its copy of the game in its room presence, with a sequence number and the
   * last few actions. Only the player whose turn it is acts; the other device replays those actions
   * (so it sees the dice and the steps), then adopts the sender's state as the truth. */
  // On claude.ai the platform's live room connects players; anywhere else (GitHub Pages) PeerJS does.
  const onClaude = !!(window.claude && typeof window.claude.use === 'function');
  const roomP = onClaude
    ? Promise.resolve(window.claude.use('room')).catch(() => null)
    : Promise.resolve(window.PeerRoom || null);
  const inviteBase = () => (onClaude ? ARTIFACT_URL : location.href.split('#')[0]);
  let net = null; // { code, role, name, color, nr, peers, failed, full }
  const online = () => !!(state && state.online);
  const ownerOf = (p) => (p.type === 'cpu' ? p.owner : p.id);
  const isMine = (pi) => !online() || ownerOf(state.players[pi]) === myId;
  /** The other people in this online game (computer players excluded). */
  const others = () => (online() ? state.players.filter((p) => p.type === 'human' && p.id !== myId) : []);
  const here = (id) => id === myId || !!(net && net.peers.some((p) => !p.sameTab && p.presence && p.presence.id === id));
  const offlineOthers = () => others().filter((p) => !here(p.id));
  const andList = (xs) => (xs.length <= 1 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]);
  const othersNames = () => andList(others().map((p) => p.name));

  const bytes = (o) => new TextEncoder().encode(JSON.stringify(o)).length;
  function publish() {
    if (!net || !net.nr) return;
    const g = state && state.online && state.online.code === net.code ? { s: state } : null;
    const p = { app: 'ludo', id: myId, name: net.name, color: net.color, code: net.code, g, chat: myRecentChat(), voice: voice.on };
    while (p.chat.length && bytes(p) > 3800) p.chat.shift(); // room presence is capped at 4 KiB
    net.nr.presence(p).catch(() => {});
  }

  /* ---------- Chat between online players ----------
   * Each device shares its own last few messages in its presence; the other device merges them
   * into its history by id. History is kept per game code, so a refresh keeps the conversation. */
  const CHAT_KEY = 'ludo.chat.v1', CHAT_MAX = 200, CHAT_LEN = 200;
  const QUICK = ['Good luck!', 'Nice move!', 'Oh no!', 'Hurry up!', 'Good game!'];
  let chat = { code: null, msgs: [] }, unread = 0, lastSend = 0;
  const okMsg = (m) => m && typeof m.id === 'string' && m.id.length <= 16 && typeof m.from === 'string' && m.from.length <= 24
    && typeof m.text === 'string' && m.text.length > 0 && m.text.length <= CHAT_LEN && Number.isFinite(m.at);
  function chatFor(code) {
    if (chat.code === code) return;
    let msgs = [];
    try { const c = JSON.parse(localStorage.getItem(CHAT_KEY)); if (c && c.code === code && Array.isArray(c.msgs)) msgs = c.msgs.filter(okMsg); } catch (e) { /* ignore */ }
    chat = { code, msgs };
    unread = 0;
    renderChat();
  }
  function saveChat() { try { localStorage.setItem(CHAT_KEY, JSON.stringify(chat)); } catch (e) { /* ignore */ } }
  function myRecentChat() { return chat.code && net && chat.code === net.code ? chat.msgs.filter((m) => m.from === myId).slice(-8) : []; }
  const chatOpen = () => !$('chat').hidden;
  function nameOf(id) {
    if (id === myId) return 'You';
    const p = state && state.online && state.players.find((q) => q.id === id);
    if (p) return p.name;
    const peer = ludoPeers().find((q) => q.presence.id === id);
    return (peer && String(peer.presence.name || '').slice(0, 12)) || 'Friend';
  }
  function colorOf(id) {
    const p = state && state.online && state.players.find((q) => q.id === id);
    return p ? HEX[p.color] : '#6b8790';
  }
  function ingestChat() {
    if (!net) return;
    chatFor(net.code);
    let fresh = null;
    const known = new Set(chat.msgs.map((m) => m.id));
    for (const p of ludoPeers()) {
      const list = Array.isArray(p.presence.chat) ? p.presence.chat : [];
      for (const m of list) {
        if (!okMsg(m) || m.from !== p.presence.id || known.has(m.id)) continue;
        const copy = { id: m.id, from: m.from, at: m.at, text: m.text };
        chat.msgs.push(copy); known.add(m.id); fresh = copy;
      }
    }
    if (!fresh) return;
    chat.msgs.sort((a, b) => a.at - b.at);
    chat.msgs = chat.msgs.slice(-CHAT_MAX);
    saveChat();
    if (!chatOpen()) { unread++; toast(`${nameOf(fresh.from)}: ${fresh.text}`); }
    Sfx.msg();
    renderChat();
  }
  function sendChat(text) {
    text = String(text || '').replace(/\s+/g, ' ').trim().slice(0, CHAT_LEN).replace(/[\uD800-\uDBFF]$/, ''); // never split an emoji
    if (!text || !net) return false;
    const now = Date.now();
    if (now - lastSend < 400) return false;
    lastSend = now;
    chatFor(net.code);
    chat.msgs.push({ id: randId(10), from: myId, at: now, text });
    chat.msgs = chat.msgs.slice(-CHAT_MAX);
    saveChat();
    publish();
    renderChat();
    return true;
  }
  function renderChat() {
    const list = $('chatList');
    const os = others();
    $('chatTitle').textContent = os.length === 1 ? `Chat with ${os[0].name}` : os.length ? 'Group chat' : 'Chat';
    if (!chat.msgs.length) {
      list.innerHTML = '<li class="chat-empty">No messages yet. Say hello!</li>';
    } else {
      let prev = null;
      list.innerHTML = chat.msgs.map((m) => {
        const me = m.from === myId, head = m.from !== prev;
        prev = m.from;
        const time = new Date(m.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        return `<li class="bubble${me ? ' me' : ''}" style="--c:${colorOf(m.from)}">${head && !me ? `<span class="who">${esc(nameOf(m.from))}</span>` : ''}<span class="tx">${esc(m.text)}</span><time>${time}</time></li>`;
      }).join('');
    }
    list.scrollTop = list.scrollHeight;
    if (chatOpen()) unread = 0;
    $('chatBadge').hidden = !unread;
    $('chatBadge').textContent = unread > 9 ? '9+' : String(unread);
    const live = !!(net && net.nr && (typeof net.nr.connected !== 'function' || net.nr.connected()));
    const off = offlineOthers().map((p) => p.name);
    $('chatNote').textContent = !live ? 'Not connected. Messages send when you reconnect.'
      : off.length ? `${andList(off)} ${off.length > 1 ? 'are' : 'is'} offline and will see recent messages when they return.` : '';
  }
  function setChat(open) {
    if (open && !(net && online())) return;
    $('chat').hidden = !open;
    if (open) { unread = 0; renderChat(); if (!isTouch) $('chatInput').focus(); }
    else { $('chatInput').blur(); renderChat(); }
  }
  $('btnChat').addEventListener('click', (e) => { e.currentTarget.blur(); setChat(!chatOpen()); });
  $('btnChatClose').addEventListener('click', () => setChat(false));
  $('chatQuick').innerHTML = QUICK.map((q) => `<button type="button" class="qchip">${esc(q)}</button>`).join('');
  $('chatQuick').addEventListener('click', (e) => { const b = e.target.closest('.qchip'); if (b) sendChat(b.textContent); });
  $('chatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (sendChat($('chatInput').value)) $('chatInput').value = '';
  });
  $('chatInput').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); setChat(false); } });

  /* ---------- Voice chat (PeerJS hosting only) ----------
   * Works like a call: tap the mic to join voice; you hear each other once both have joined.
   * The claude.ai page cannot carry audio between devices, so the mic is hidden there. */
  const voice = { on: false, starting: false, stream: null, audios: new Map(), meters: new Map(), ctx: null, timer: null, tick: 0, needTap: false, oppWas: false };
  const voiceAvailable = () => !onClaude && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.RTCPeerConnection);
  const voicePeers = () => { const ids = new Set(others().map((p) => p.id)); return ludoPeers().filter((p) => p.presence.voice && ids.has(p.presence.id)); };
  const voiceNames = () => andList([...new Set(voicePeers().map((p) => nameOf(p.presence.id)))]);
  async function toggleVoice() {
    if (voice.starting) return;
    if (voice.on) { stopVoice(); toast('Left voice chat'); return; }
    if (!(net && online())) return;
    if (!net.nr || !net.nr.media) { toast('Still connecting. Try again in a moment.'); return; }
    voice.starting = true; updateVoiceUI();
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      if (!net || !net.nr || !net.nr.media) { s.getTracks().forEach((t) => t.stop()); return; }
      voice.stream = s; voice.on = true;
      net.nr.media.setStream(s);
      meter('me', s);
      publish();
      voiceEnsure();
      toast(voicePeers().length ? `Voice chat with ${voiceNames()}` : 'You joined voice. Waiting for others to tap their mic.');
    } catch (e) {
      toast(e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? 'Microphone blocked. Allow it in your browser settings.' : 'No microphone found');
    } finally { voice.starting = false; updateVoiceUI(); }
  }
  function stopVoice(silent) {
    voice.on = false;
    if (voice.stream) voice.stream.getTracks().forEach((t) => t.stop());
    voice.stream = null;
    if (net && net.nr && net.nr.media) net.nr.media.setStream(null);
    for (const a of voice.audios.values()) { a.srcObject = null; a.remove(); }
    voice.audios.clear(); voice.meters.clear();
    setSpeaking(new Set());
    if (!silent) publish();
    updateVoiceUI();
  }
  function voiceEnsure() {
    if (!voice.on || !net || !net.nr || !net.nr.media) return;
    net.nr.media.ensure(ludoPeers().filter((p) => p.presence.voice).map((p) => p.peer));
  }
  function voicePeersChanged() {
    const ids = voicePeers().map((p) => p.presence.id);
    const joined = ids.filter((id) => !(voice.oppWas || []).includes(id));
    if (joined.length && !voice.on && voiceAvailable()) toast(`${andList(joined.map(nameOf))} joined voice chat. Tap the mic to talk.`);
    voice.oppWas = ids;
    voiceEnsure();
    updateVoiceUI();
  }
  function onRemoteStream(who, s) {
    let a = voice.audios.get(who);
    if (!s || !voice.on) {
      if (a) { a.srcObject = null; a.remove(); voice.audios.delete(who); }
      voice.meters.delete(who);
      updateVoiceUI();
      return;
    }
    if (!a) { a = document.createElement('audio'); a.autoplay = true; a.setAttribute('playsinline', ''); document.body.appendChild(a); voice.audios.set(who, a); }
    a.srcObject = s;
    a.play().catch(() => { voice.needTap = true; toast('Tap anywhere to hear your friend'); });
    meter(who, s);
    updateVoiceUI();
  }
  document.addEventListener('pointerdown', () => {
    if (!voice.needTap) return;
    voice.needTap = false;
    voice.audios.forEach((a) => a.play().catch(() => {}));
    if (voice.ctx && voice.ctx.state === 'suspended') voice.ctx.resume().catch(() => {});
  }, true);
  function meter(key, stream) {
    try {
      if (!voice.ctx) { const C = window.AudioContext || window.webkitAudioContext; voice.ctx = new C(); }
      if (voice.ctx.state === 'suspended') voice.ctx.resume().catch(() => {});
      const an = voice.ctx.createAnalyser();
      an.fftSize = 512;
      voice.ctx.createMediaStreamSource(stream).connect(an); // analysis only, not played through here
      voice.meters.set(key, { an, buf: new Uint8Array(an.fftSize) });
    } catch (e) { /* no level meter; voice still works */ }
    if (!voice.timer) voice.timer = setInterval(meterTick, 120);
  }
  function meterTick() {
    if (!voice.on) { clearInterval(voice.timer); voice.timer = null; setSpeaking(new Set()); return; }
    const talking = new Set();
    for (const [key, m] of voice.meters) {
      m.an.getByteTimeDomainData(m.buf);
      let sum = 0;
      for (const v of m.buf) { const d = (v - 128) / 128; sum += d * d; }
      if (Math.sqrt(sum / m.buf.length) > 0.035) {
        const id = key === 'me' ? myId : (ludoPeers().find((p) => p.peer === key) || { presence: {} }).presence.id;
        if (id) talking.add(id);
      }
    }
    setSpeaking(talking);
    if (++voice.tick % 40 === 0) voiceEnsure(); // re-dial if a call dropped
  }
  function setSpeaking(ids) {
    const colors = new Set(state && state.online ? state.players.filter((p) => ids.has(p.id)).map((p) => p.color) : []);
    document.querySelectorAll('.yard').forEach((y) => y.classList.toggle('speaking', colors.has(y.dataset.color)));
  }
  function updateVoiceUI() {
    const b = $('btnMic');
    const show = online() && !!net && voiceAvailable();
    b.hidden = !show;
    if (!show) return;
    const connected = voice.on && voice.audios.size > 0;
    const asking = !voice.on && voicePeers().length > 0;
    b.classList.toggle('on', voice.on);
    b.classList.toggle('ask', asking);
    b.classList.toggle('busy', voice.starting);
    b.setAttribute('aria-pressed', String(voice.on));
    const label = voice.on ? (connected ? `Leave voice chat with ${voiceNames()}` : 'Leave voice chat (waiting for others)')
      : asking ? `${voiceNames()} ${voicePeers().length > 1 ? 'are' : 'is'} in voice chat. Tap to join` : 'Join voice chat';
    b.setAttribute('aria-label', label);
    b.title = label + ' (V)';
  }
  $('btnMic').addEventListener('click', (e) => { e.currentTarget.blur(); toggleVoice(); });
  addEventListener('pagehide', () => { if (voice.on) stopVoice(true); });
  function stamp(a) {
    if (!online()) return;
    state.seq = (state.seq | 0) + 1;
    a.seq = state.seq;
    state.acts = [...(state.acts || []), a].slice(-12);
  }
  function leaveNet() {
    if (voice.on || voice.stream) stopVoice(true);
    if (net && net.nr && typeof net.nr.leave === 'function') net.nr.leave().catch(() => {});
    net = null;
    $('chat').hidden = true;
    $('btnChat').hidden = true;
  }
  async function connectNet(code, role, name, color, showUi) {
    leaveNet();
    const my = net = { code, role, name, color, nr: null, peers: [], failed: false, full: false };
    chatFor(code);
    if (showUi) showLobby();
    updateLobby();
    const room = await roomP;
    if (net !== my) return;
    if (!room) { my.failed = true; updateLobby(); hud(); return; }
    try { my.nr = await room.join('ludo-' + code); } catch (e) {
      if (typeof room.presence === 'function') my.nr = room; // claude.ai: fall back to the shared lobby
      else { my.failed = true; updateLobby(); hud(); return; }
    }
    if (net !== my) { if (my.nr !== room) my.nr.leave().catch(() => {}); return; }
    if (my.nr.media) my.nr.media.onStream((who, s) => { if (net === my) onRemoteStream(who, s); });
    if (typeof my.nr.onConnection === 'function') my.nr.onConnection(() => { if (net === my) { updateLobby(); hud(); } });
    my.nr.onPeers((ch) => {
      if (net !== my) return;
      my.peers = ch.peers;
      sync();
      ingestChat();
      if (chatOpen()) renderChat();
      voicePeersChanged();
      updateLobby();
      hud();
    }, () => { my.failed = true; updateLobby(); hud(); });
    publish();
    updateLobby();
  }
  function ludoPeers() {
    return net ? net.peers.filter((p) => !p.sameTab && p.presence && p.presence.app === 'ludo' && p.presence.code === net.code && p.presence.id !== myId) : [];
  }
  const TEAM_NAME = ['Red & Yellow', 'Green & Blue'];
  const teamLabel = (color) => TEAM_NAME[L.teamOf(color)] + ' team';
  const mover = () => (state ? L.moverIndex(state) : 0);
  const partnerOf = (pi) => state.players[L.partnerIndex(state, pi)];
  const cleanName = (v) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 12);
  /** Friends waiting in the lobby, in the order they arrived, at most 3. */
  function lobbyGuests() {
    const seen = new Set(), out = [];
    for (const p of ludoPeers()) {
      const id = p.presence.id;
      if (typeof id !== 'string' || !id || id.length > 24 || seen.has(id) || (p.presence.g && p.presence.g.s)) continue;
      seen.add(id); out.push(p);
    }
    return out.slice(0, 3);
  }
  /** Seat the host and friends, honouring colour choices where free; optionally fill the rest with computer players. */
  function seatPlayers(guests, fill) {
    const taken = new Set([net.color]);
    const out = [{ name: net.name, color: net.color, type: 'human', id: myId }];
    const later = [];
    for (const g of guests) {
      const c = g.presence.color, name = cleanName(g.presence.name) || 'Friend', id = g.presence.id;
      if (L.COLORS.includes(c) && !taken.has(c)) { taken.add(c); out.push({ name, color: c, type: 'human', id }); }
      else later.push({ name, id });
    }
    const order = [OPP[net.color], ...L.COLORS];
    for (const g of later) { const c = order.find((x) => !taken.has(x)); taken.add(c); out.push({ name: g.name, color: c, type: 'human', id: g.id }); }
    if (fill) {
      let k = 0;
      for (const c of L.COLORS) if (!taken.has(c)) out.push({ name: CPU_NAMES[k++] || 'CPU', color: c, type: 'cpu', owner: myId });
    }
    return out;
  }
  function remoteOk(s) {
    return L.isValidState(s) && s.online && net && s.online.code === net.code && typeof s.online.gid === 'string'
      && Number.isInteger(s.seq) && s.players.some((p) => p.type === 'human')
      && s.players.every((p) => (p.type === 'human' ? typeof p.id === 'string' : typeof p.owner === 'string'));
  }
  function bestRemote() {
    let best = null;
    for (const p of ludoPeers()) {
      const s = p.presence.g && p.presence.g.s;
      if (remoteOk(s) && (!best || s.seq > best.seq)) best = s;
    }
    return best;
  }
  let syncing = false;
  // Safety net: catch up every few seconds even if a room update was missed.
  setInterval(() => { if (net && net.nr && !busy) sync(); }, 3000);
  async function sync() {
    if (!net || syncing) return;
    const r = bestRemote();
    if (!r) return;
    if (!r.players.some((p) => p.id === myId)) {
      if (!(state && state.online && state.online.code === net.code)) { net.full = true; updateLobby(); }
      return;
    }
    const local = state && state.online && state.online.code === net.code ? state : null;
    if (local && r.seq <= (local.seq | 0)) return;
    syncing = true;
    try {
      while (busy) await sleep(50);
      const cur0 = state && state.online && state.online.code === net.code ? state : null;
      if (cur0 && cur0.online.gid === r.online.gid && $('lobby').hidden) {
        const acts = (r.acts || []).filter((a) => a.seq > cur0.seq).sort((a, b) => a.seq - b.seq);
        if (acts.length === r.seq - cur0.seq && acts.every((a, i) => a.seq === cur0.seq + 1 + i)) {
          for (const a of acts) {
            const ok = a.t === 'r' ? await doRoll(a.v) : await doMove(a.k, true);
            if (!ok) break;
          }
        }
      }
      if (net) adopt(bestRemote() || r);
    } finally { syncing = false; }
    const again = bestRemote();
    if (again && state && again.seq > (state.seq | 0)) sync();
  }
  function adopt(s) {
    if (!remoteOk(s)) return;
    if (state && state.online && state.online.gid === s.online.gid && (state.seq | 0) > s.seq) return;
    const fresh = !state || !state.online || state.online.gid !== s.online.gid || els.length !== s.players.length;
    if (fresh) { gen++; clearTimeout(timer); busy = false; stopConfetti(); $('winner').hidden = true; }
    state = JSON.parse(JSON.stringify(s));
    ['setup', 'lobby'].forEach((id) => { $(id).hidden = true; });
    if (fresh) {
      buildPieces();
      if (state.teams) {
        const side = (t) => andList(state.players.filter((q) => L.teamOf(q.color) === t).map((q) => (q.type === 'human' && q.id === myId ? 'you' : q.name)));
        setMsg(`Team game: ${side(0)} vs ${side(1)}.`);
      } else setMsg(online() && others().length ? `Playing online with ${othersNames()}.` : '');
    }
    if (state.dice) showFace(state.dice);
    save();
    render();
    if (state.phase === 'over') showWinner(!fresh);
    else schedule();
  }

  /* lobby overlay: invite link / join form / status */
  function showLobby() {
    $('setup').hidden = true;
    $('lobby').hidden = false;
    $('joinForm').hidden = true;
    updateLobby();
  }
  function updateLobby() {
    if ($('lobby').hidden || !$('joinForm').hidden) return;
    const host = net && net.role === 'host';
    const ready = !!(net && net.nr && !net.failed && !net.full);
    $('lobbyTitle').textContent = host ? 'Invite friends' : 'Joining game';
    $('inviteBox').hidden = !host;
    // who is in: the host sees its seats; a friend sees everyone waiting
    const guests = ready ? lobbyGuests() : [];
    const fill = $('fillCpu').checked;
    let rows = [];
    if (host) {
      // preview the seats exactly as they will be dealt, colours included
      seatPlayers(guests, fill).forEach((p) => rows.push({
        name: (p.id === myId ? `${p.name} (you, host)` : p.type === 'cpu' ? `${p.name} (computer)` : p.name)
          + ((fill || guests.length === 3) && $('teamOnline').checked ? ` · ${teamLabel(p.color)}` : ''),
        color: p.color, open: p.type === 'cpu',
      }));
      if (!fill) for (let i = guests.length; i < 3; i++) rows.push({ open: true, name: 'Open seat' });
    } else if (ready) {
      // colours are dealt by the host when the game starts
      rows.push({ name: `${net.name} (you)` });
      ludoPeers().forEach((p) => rows.push({ name: cleanName(p.presence.name) || 'Friend' }));
    }
    $('lobbyPlayers').innerHTML = rows.map((r) => `<li class="${r.open ? 'open' : ''}"><span class="dot" style="--c:${HEX[r.color] || '#c3d1d7'}"></span>${esc(r.name)}</li>`).join('');
    $('lobbyPlayers').hidden = !rows.length;
    $('fillRow').hidden = !host || !ready;
    $('btnLobbyStart').hidden = !host || !ready;
    const n = 1 + guests.length;
    $('btnLobbyStart').disabled = guests.length === 0;
    const seats = fill ? 4 : n;
    $('teamRowOnline').hidden = !host || !ready || seats !== 4;
    const teamsOnline = seats === 4 && $('teamOnline').checked;
    $('btnLobbyStart').textContent = guests.length ? (teamsOnline ? 'Start team game: 2 vs 2' : `Start game: ${seats} players`) : 'Start game';
    if (net) {
      $('inviteLink').value = `${inviteBase()}#g-${net.code}`;
      $('lobbyCode').textContent = net.code;
    }
    let st;
    if (!net) st = '';
    else if (net.failed) st = onClaude
      ? 'Online play is not available here. Open the game from its claude.ai link while signed in. Your friend must be invited to the page too.'
      : 'Could not reach the online service. Check your internet connection, then try again.';
    else if (!net.nr || (typeof net.nr.connected === 'function' && !net.nr.connected())) st = 'Connecting…';
    else if (net.full) st = 'This game has already started without you. Ask the host for a new link.';
    else if (host) st = !guests.length ? 'Waiting for friends to open the link…'
      : guests.length === 3 ? 'The table is full. Start when you are ready.' : 'Start now, or wait for more friends.';
    else st = ludoPeers().length ? 'Waiting for the host to start the game…' : 'Waiting for the host. Keep this page open.';
    $('lobbyStatus').textContent = st;
  }
  $('fillCpu').addEventListener('change', updateLobby);
  $('teamOnline').addEventListener('change', updateLobby);
  $('btnLobbyStart').addEventListener('click', () => {
    if (!net || net.role !== 'host') return;
    const guests = lobbyGuests();
    if (!guests.length) { toast('Wait for at least one friend to join'); return; }
    const seated = seatPlayers(guests, $('fillCpu').checked);
    startGame(seated, { code: net.code }, { teams: seated.length === 4 && $('teamOnline').checked });
  });
  let joinColor = 'yellow';
  function openJoin(code) {
    $('setup').hidden = true; $('pause').hidden = true; paused = false;
    $('lobby').hidden = false;
    $('joinForm').hidden = false;
    $('inviteBox').hidden = true;
    $('lobbyTitle').textContent = 'Join online game';
    $('lobbyStatus').textContent = `Game code ${code}. Pick a name and colour. If the host already has your colour, you get another.`;
    $('joinName').value = (cfg.names.online && cfg.names.online[0]) || '';
    $('joinForm').dataset.code = code;
    renderJoinChips();
    setTimeout(() => $('joinName').focus(), 50);
  }
  function renderJoinChips() {
    $('joinChips').innerHTML = L.COLORS.map((c) =>
      `<button type="button" class="chip" data-jc="${c}" aria-pressed="${c === joinColor}" aria-label="${cap(c)}" style="--c:${HEX[c]}"><span></span></button>`).join('');
  }
  $('joinChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-jc]'); if (!b) return;
    joinColor = b.dataset.jc; renderJoinChips();
  });
  $('joinForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('joinName').value.trim().slice(0, 12) || 'Player 2';
    cfg.names.online = [name]; storeNames();
    Sfx.unlock();
    $('joinForm').hidden = true;
    connectNet($('joinForm').dataset.code, 'guest', name, joinColor, true);
  });
  $('btnCopy').addEventListener('click', () => {
    const v = $('inviteLink').value;
    const done = () => toast('Link copied');
    try { navigator.clipboard.writeText(v).then(done, () => { $('inviteLink').select(); toast('Select and copy the link'); }); }
    catch (e) { $('inviteLink').select(); toast('Select and copy the link'); }
  });
  $('btnLobbyCancel').addEventListener('click', () => {
    leaveNet();
    $('lobby').hidden = true;
    if (state && state.phase !== 'over' && !state.online) schedule(); else openSetup();
  });
  window.addEventListener('hashchange', () => {
    const c = hashCode();
    if (c && (!net || net.code !== c)) openJoin(c);
  });
  function loadSaved() {
    try { const s = JSON.parse(localStorage.getItem(SAVE_KEY)); return L.isValidState(s) ? s : null; } catch (e) { return null; }
  }
  if (hot && hot.snapshot) hot.snapshot(() => ({ state }));

  /* ---------- Rendering ---------- */
  function buildPieces() {
    $('tokens').innerHTML = state.players.map((p, pi) =>
      p.tokens.map((_, ti) => `<div class="token ${p.color}" data-p="${pi}" data-t="${ti}"></div>`).join('')).join('');
    els = state.players.map((p, pi) => p.tokens.map((_, ti) => $('tokens').querySelector(`[data-p="${pi}"][data-t="${ti}"]`)));
    $('yards').innerHTML = L.COLORS.map((c) => {
      const [oy, ox] = YARD[c];
      const p = state.players.find((q) => q.color === c);
      return `<div class="yard${p ? '' : ' unused'}" data-color="${c}" style="top:${oy / 15 * 100}%;left:${ox / 15 * 100}%;--c:${HEX[c]}">
        ${p ? `<div class="label">${esc(p.name)}${p.type === 'cpu' ? '<small>CPU</small>' : ''}</div><div class="done"></div>` : ''}</div>`;
    }).join('');
  }

  function setPos(el, [y, x], s) {
    el.style.left = (x / 15 * 100) + '%';
    el.style.top = (y / 15 * 100) + '%';
    if (s != null) el.style.setProperty('--s', s);
  }

  const OFFS = {
    2: [[0, -0.2], [0, 0.2]],
    3: [[-0.18, 0], [0.16, -0.2], [0.16, 0.2]],
    4: [[-0.19, -0.19], [-0.19, 0.19], [0.19, -0.19], [0.19, 0.19]],
  };
  function layout() {
    const groups = new Map();
    pos = state.players.map((p, pi) => p.tokens.map((q, ti) => {
      const at = spot(p.color, q, ti);
      const key = at[0].toFixed(2) + ',' + at[1].toFixed(2);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push([pi, ti]);
      return at;
    }));
    for (const g of groups.values()) {
      const n = g.length;
      g.forEach(([pi, ti], k) => {
        let [y, x] = pos[pi][ti];
        let off = [0, 0];
        if (n > 1) {
          off = OFFS[n] ? OFFS[n][k] : [0.27 * Math.sin(k / n * 2 * Math.PI), 0.27 * Math.cos(k / n * 2 * Math.PI)];
        }
        y += off[0]; x += off[1];
        pos[pi][ti] = [y, x];
        const el = els[pi][ti];
        el.style.zIndex = n > 1 ? String(2 + k) : '';
        setPos(el, [y, x], n === 1 ? 1 : n === 2 ? 0.76 : 0.64);
      });
    }
  }

  const DIE = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
  function showFace(v) {
    const die = $('die');
    if (!die.children.length) die.innerHTML = '<i></i>'.repeat(9);
    [...die.children].forEach((pip, i) => pip.classList.toggle('on', DIE[v].includes(i)));
    die.dataset.face = v;
  }

  /** Distinct choices for the human player: one token per distinct position, most advanced first. */
  function choices() {
    if (!state || state.phase !== 'move') return [];
    const t = state.players[mover()].tokens, seen = new Set();
    return L.movableTokens(state).sort((a, b) => t[b] - t[a]).filter((i) => !seen.has(t[i]) && seen.add(t[i]));
  }
  const humanTurn = () => state && state.phase !== 'over' && cur().type === 'human' && isMine(state.current);
  const canRoll = () => humanTurn() && state.phase === 'roll' && !busy && !paused && !overlayOpen();
  const canPick = () => humanTurn() && state.phase === 'move' && !busy && !paused && !overlayOpen();

  function hud() {
    if (!state) return;
    const p = cur(), over = state.phase === 'over';
    const shown = over ? state.players[state.winner] : p;
    document.documentElement.style.setProperty('--turn', HEX[shown.color]);
    $('turnDot').style.setProperty('--c', HEX[shown.color]);
    $('dice').style.setProperty('--c', HEX[shown.color]);
    const mine = online() ? isMine(over ? state.winner : state.current) : shown.name === 'You';
    $('turnName').textContent = over ? (mine ? 'You won!' : `${shown.name} won!`) : mine ? 'Your turn' : `${shown.name}'s turn`;
    let hint;
    if (over) hint = 'Game over';
    else if (online() && (!net || net.failed)) hint = 'Not connected. Reopen the game link to reconnect.';
    else if (online() && !isMine(state.current)) {
      const owner = state.players.find((q) => q.type === 'human' && q.id === ownerOf(p));
      const ownerName = owner ? owner.name : 'the host';
      if (p.type === 'cpu') hint = here(ownerOf(p)) ? 'Computer is playing…' : `Waiting for ${ownerName}, whose device plays the computer`;
      else hint = here(p.id) ? `Waiting for ${p.name}…` : `${p.name} is offline. Waiting for them to come back…`;
    }
    else if (online() && offlineOthers().length && p.type === 'human') hint = `${andList(offlineOthers().map((q) => q.name))} offline, but you can play your turn`;
    else if (p.type === 'cpu') hint = state.phase === 'roll' ? 'Computer is rolling…' : 'Computer is choosing a move…';
    else if (state.phase === 'roll') hint = isTouch ? 'Tap the dice to roll' : 'Click the dice or press Space';
    else hint = isTouch ? 'Tap a glowing token' : 'Click a glowing token or press 1–' + Math.max(1, choices().length);
    if (p.type === 'human' && isMine(state.current) && state.sixes > 0 && state.phase === 'roll') hint += ` · ${state.sixes} six${state.sixes > 1 ? 'es' : ''} so far`;
    if (!over && state.teams && mover() !== state.current) hint = `Your tokens are home. Move ${partnerOf(state.current).name}'s. ` + hint;
    else if (!over && state.teams && p.type === 'human' && isMine(state.current)) hint += ` · partner ${partnerOf(state.current).name}`;
    $('turnHint').textContent = hint;

    const ready = canRoll();
    $('dice').disabled = !ready;
    $('dice').classList.toggle('ready', ready);

    document.querySelectorAll('.yard').forEach((y) => {
      y.classList.toggle('active', !over && y.dataset.color === p.color);
      const pl = state.players.find((q) => q.color === y.dataset.color);
      const done = y.querySelector('.done');
      if (pl && done) { const n = pl.tokens.filter((q) => q === L.FINISH).length; done.textContent = n ? `${n}/4 home` : ''; }
    });

    const pick = canPick(), list = pick ? choices() : [];
    els.forEach((row, pi) => row.forEach((el, ti) => {
      const mi = mover();
      const k = pi === mi ? list.indexOf(ti) : -1;
      el.classList.toggle('movable', pick && pi === mi && L.movableTokens(state).includes(ti));
      if (k >= 0 && !isTouch) el.dataset.k = k + 1; else delete el.dataset.k;
    }));
    $('board').classList.toggle('pick', pick);

    $('btnChat').hidden = !(online() && net);
    updateVoiceUI();
    if (!online() && chatOpen()) $('chat').hidden = true;
    $('players').innerHTML = state.players.map((q, i) => {
      const n = q.tokens.filter((t) => t === L.FINISH).length;
      return `<li class="${i === state.current && !over ? 'on' : ''}"><span class="dot" style="--c:${HEX[q.color]}"></span>
        <span class="nm">${esc(q.name)}${state.teams ? `<small class="tm"> & ${esc(partnerOf(i).name)}</small>` : ''}</span><span class="ct">${online() && q.type === 'human' && !here(q.id) ? 'offline · ' : ''}${n}/4 home</span></li>`;
    }).join('');
  }
  function render() { if (state) { layout(); hud(); } }

  let msgTimer = null;
  function setMsg(text, kind) {
    const m = $('msg');
    m.textContent = text || '';
    m.className = 'msg' + (kind ? ' ' + kind : '');
    clearTimeout(msgTimer);
  }
  let toastTimer = null;
  function toast(text) {
    const t = $('toast'); t.textContent = text; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 1800);
  }

  /* ---------- Turn driver ---------- */
  function schedule() {
    clearTimeout(timer);
    if (!state) return;
    hud();
    if (busy || paused || overlayOpen()) return;
    if (state.phase === 'over') { showWinner(true); return; }
    const p = cur();
    if (state.phase === 'roll') {
      if (p.type === 'cpu' && isMine(state.current)) timer = setTimeout(doRoll, CPU_ROLL_MS);
    } else {
      if (p.type === 'cpu' && isMine(state.current)) timer = setTimeout(() => doMove(L.chooseMove(state)), CPU_MOVE_MS);
      else if (isMine(state.current) && choices().length === 1) timer = setTimeout(() => doMove(choices()[0]), AUTO_MOVE_MS);
    }
  }

  function randomDie() {
    if (window.crypto && crypto.getRandomValues) {
      const a = new Uint8Array(1);
      do crypto.getRandomValues(a); while (a[0] >= 252);
      return (a[0] % 6) + 1;
    }
    return 1 + Math.floor(Math.random() * 6);
  }

  async function animateDice(v) {
    const die = $('die');
    Sfx.roll();
    die.classList.remove('rolling'); void die.offsetWidth; die.classList.add('rolling');
    for (let i = 0; i < 7; i++) { showFace(1 + Math.floor(Math.random() * 6)); await sleep(70); }
    showFace(v);
    await sleep(80);
  }

  /** Roll the dice. `remoteValue` replays a roll made on the other device. Resolves true if applied. */
  async function doRoll(remoteValue) {
    const remote = remoteValue != null;
    if (!state || busy || state.phase !== 'roll' || (!remote && paused)) return false;
    if (!remote && !isMine(state.current)) return false;
    const value = remote ? remoteValue : randomDie();
    let res;
    try { res = L.roll(state, value); } catch (e) { return false; }
    busy = true; clearTimeout(timer);
    const g = gen;
    const who = cur();
    $('dice').disabled = true; $('dice').classList.remove('ready');
    els.forEach((row) => row.forEach((el) => el.classList.remove('movable')));
    state = res.state;
    if (!remote) stamp({ t: 'r', v: value });
    save();
    await animateDice(value);
    if (g !== gen) return false;
    if (res.outcome === 'threeSixes') {
      setMsg(`${who.name} rolled three 6s in a row. Turn lost!`, 'bad'); Sfx.bad(); await sleep(1300);
    } else if (res.outcome === 'noMove') {
      setMsg(`${who.name} rolled ${value}. No token can move.`); Sfx.nomove(); await sleep(950);
    } else if (res.outcome === 'noMoveExtra') {
      setMsg(`${who.name} rolled a 6 but no token can move. Roll again!`, 'good'); Sfx.six(); await sleep(950);
    } else if (value === 6) {
      setMsg(`${who.name} rolled a 6!${state.sixes === 2 ? ' One more 6 loses the turn.' : ''}`, 'good'); Sfx.six();
    } else {
      setMsg(`${who.name} rolled ${value}.`);
    }
    if (g !== gen) return false;
    busy = false;
    render();
    schedule();
    return true;
  }

  /** Move a token. `remote` replays a move made on the other device. Resolves true if applied. */
  async function doMove(ti, remote) {
    if (!state || busy || state.phase !== 'move' || ti == null || (!remote && paused)) return false;
    if (!remote && !isMine(state.current)) return false;
    if (!L.movableTokens(state).includes(ti)) return false;
    busy = true; clearTimeout(timer);
    const g = gen, prev = state;
    const res = L.move(state, ti);
    state = res.state;
    if (!remote) stamp({ t: 'm', k: ti });
    save();
    els.forEach((row) => row.forEach((x) => x.classList.remove('movable')));
    $('board').classList.remove('pick');
    const me = prev.players[res.owner], el = els[res.owner][ti]; // the moved token (partner's in team play)
    el.classList.add('moving'); el.style.zIndex = '30';
    if (res.from === L.HOME) {
      el.classList.add('slow'); setPos(el, spot(me.color, 0, ti), 1); Sfx.out();
      await sleep(470); el.classList.remove('slow');
    } else {
      for (const p of res.path) {
        setPos(el, spot(me.color, p, ti), 1); Sfx.step(p);
        await sleep(STEP_MS);
        if (g !== gen) return false;
      }
    }
    el.classList.remove('moving');
    if (g !== gen) return false;
    if (res.captures.length) {
      Sfx.capture();
      for (const c of res.captures) {
        const ce = els[c.player][c.token];
        ce.classList.add('slow');
        setPos(ce, spot(prev.players[c.player].color, L.HOME, c.token), 1);
      }
      await sleep(520);
      res.captures.forEach((c) => els[c.player][c.token].classList.remove('slow'));
      if (g !== gen) return false;
    }
    if (res.reached) Sfx.home();

    const roller = prev.players[res.player]; // who rolled (may differ from the token owner in team play)
    if (res.captures.length) {
      const names = [...new Set(res.captures.map((c) => prev.players[c.player].name))].join(' and ');
      setMsg(`${roller.name} captured ${names}${res.captures.length > 1 ? ` (${res.captures.length} tokens)` : ''}! ${res.won ? '' : 'Roll again.'}`, 'good');
    } else if (res.reached) {
      setMsg(`${roller.name} brought a token home!${res.won ? '' : ' Roll again.'}`, 'good');
    } else if (res.extra) {
      setMsg(`${roller.name} rolled a 6, so roll again.`, 'good');
    } else {
      setMsg('');
    }
    busy = false;
    render();
    if (res.won) { await sleep(400); if (g === gen) showWinner(true); return true; }
    schedule();
    return true;
  }

  /* ---------- Input ---------- */
  function humanRoll() { if (canRoll()) { Sfx.unlock(); doRoll(); } }
  $('dice').addEventListener('click', (e) => { e.currentTarget.blur(); humanRoll(); });

  $('board').addEventListener('click', (e) => {
    if (!canPick()) return;
    const r = $('board').getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width * 15, y = (e.clientY - r.top) / r.height * 15;
    let best = null, bestD = 1.7; // generous tap radius, in cells
    for (const ti of L.movableTokens(state)) {
      const [py, px] = pos[mover()][ti];
      const d = Math.hypot(px - x, py - y);
      if (d < bestD) { bestD = d; best = ti; }
    }
    if (best != null) doMove(best);
  });

  document.addEventListener('keydown', (e) => {
    if (e.target.closest && e.target.closest('input, textarea, select')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if (k === ' ' || e.code === 'Space') {
      e.preventDefault();
      if (!overlayOpen()) humanRoll();
    } else if (k === 'Escape' && chatOpen()) {
      setChat(false);
    } else if ((k === 'v' || k === 'V') && online() && net && voiceAvailable() && !overlayOpen()) {
      toggleVoice();
    } else if ((k === 'c' || k === 'C') && online() && net && !overlayOpen()) {
      e.preventDefault();
      setChat(!chatOpen());
    } else if (k === 'p' || k === 'P' || k === 'Escape') {
      if (!$('pause').hidden) setPaused(false);
      else if (!$('setup').hidden) { if (k === 'Escape' && state && state.phase !== 'over') closeSetup(); }
      else if ($('winner').hidden && state && state.phase !== 'over') setPaused(true);
    } else if (k === 'm' || k === 'M') {
      toggleMute();
    } else if (/^[1-4]$/.test(k) && canPick()) {
      const ti = choices()[+k - 1];
      if (ti != null) doMove(ti);
    } else if (k === 'Enter' && canRoll() && document.activeElement === document.body) {
      humanRoll();
    }
  });
  document.addEventListener('keyup', (e) => {
    if ((e.key === ' ' || e.code === 'Space') && !(e.target.closest && e.target.closest('input, textarea'))) e.preventDefault();
  });
  ['pointerdown', 'keydown'].forEach((t) => document.addEventListener(t, () => Sfx.unlock(), { once: true, capture: true }));

  function syncMute() {
    document.body.classList.toggle('muted', Sfx.muted);
    $('btnSound').setAttribute('aria-label', Sfx.muted ? 'Turn sound on' : 'Mute sound');
    $('btnSound2').textContent = Sfx.muted ? 'Sound: off' : 'Sound: on';
  }
  function toggleMute() { Sfx.setMuted(!Sfx.muted); syncMute(); toast(Sfx.muted ? 'Sound off' : 'Sound on'); }
  $('btnSound').addEventListener('click', (e) => { e.currentTarget.blur(); toggleMute(); });
  $('btnSound2').addEventListener('click', toggleMute);

  /* ---------- Pause / restart ---------- */
  function setPaused(v) {
    if (v && (!state || state.phase === 'over' || overlayOpen())) return;
    paused = v;
    $('pause').hidden = !v;
    if (v) { clearTimeout(timer); resetRestartBtn(); $('btnResume').focus(); }
    else schedule();
    hud();
  }
  $('btnPause').addEventListener('click', (e) => {
    e.currentTarget.blur();
    if (paused) setPaused(false); else if (state && state.phase !== 'over' && !overlayOpen()) setPaused(true);
    else if (!state || state.phase === 'over') openSetup();
  });
  $('btnResume').addEventListener('click', () => setPaused(false));
  let restartArmed = null;
  function resetRestartBtn() {
    clearTimeout(restartArmed); restartArmed = null;
    $('btnRestart').textContent = 'Restart game'; $('btnRestart').classList.remove('confirm');
  }
  $('btnRestart').addEventListener('click', () => {
    if (!restartArmed) {
      $('btnRestart').textContent = 'Tap again to restart'; $('btnRestart').classList.add('confirm');
      restartArmed = setTimeout(resetRestartBtn, 3000);
      return;
    }
    resetRestartBtn();
    restart();
  });
  $('btnNew').addEventListener('click', () => { $('pause').hidden = true; paused = false; if (online()) leaveNet(); openSetup(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state && state.phase !== 'over' && !overlayOpen()) setPaused(true);
  });

  function restart() {
    const players = state.players.map(({ name, color, type, id, owner }) => ({ name, color, type, id, owner }));
    startGame(players, online() && net ? { code: state.online.code } : null, { teams: !!state.teams });
  }

  /** Start a fresh game. `onlineInfo` ({ code }) makes it a two-device game shared through the room. */
  function startGame(players, onlineInfo, opts) {
    gen++; clearTimeout(timer);
    busy = false; paused = false;
    stopConfetti();
    ['setup', 'pause', 'winner', 'lobby'].forEach((id) => { $(id).hidden = true; });
    const prevSeq = onlineInfo && state && state.online && state.online.code === onlineInfo.code ? (state.seq | 0) : 0;
    const teams = !!(opts && opts.teams) && players.length === 4;
    state = L.createGame(players, { teams });
    if (onlineInfo) {
      state.players.forEach((q) => {
        const src = players.find((x) => x.color === q.color);
        if (q.type === 'cpu') q.owner = src.owner || myId; else q.id = src.id;
      });
      state.online = { code: onlineInfo.code, gid: randId(8) };
      state.seq = prevSeq + 1;
      state.acts = [];
    } else if (net) {
      leaveNet();
    }
    save();
    buildPieces();
    if (teams) {
      const side = (t) => andList(state.players.filter((q) => L.teamOf(q.color) === t).map((q) => q.name));
      setMsg(`Teams: ${side(0)} vs ${side(1)}. ${cur().name === 'You' ? 'You go' : cur().name + ' goes'} first.`);
    } else setMsg(`${cur().name === 'You' ? 'You go' : cur().name + ' goes'} first. Roll a 6 to bring a token out.`);
    render();
    schedule();
  }

  /* ---------- Winner ---------- */
  function showWinner(celebrate) {
    if (!state || state.phase !== 'over') return;
    if (!$('winner').hidden) return;
    paused = false; $('pause').hidden = true;
    const w = state.players[state.winner];
    $('winBadge').style.setProperty('--c', HEX[w.color]);
    $('winBadge').innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#fff" d="M7 3h10v2h3v3a4 4 0 0 1-4 4h-.3A5 5 0 0 1 13 14.9V18h3v3H8v-3h3v-3.1A5 5 0 0 1 8.3 12H8a4 4 0 0 1-4-4V5h3V3zm0 4H6v1a2 2 0 0 0 1 1.7V7zm10 0v2.7A2 2 0 0 0 18 8V7h-1z"/></svg>';
    const score = (p) => p.tokens.filter((t) => t === L.FINISH).length * 1000 + p.tokens.reduce((a, t) => a + Math.max(0, t), 0);
    const home = (p) => p.tokens.filter((t) => t === L.FINISH).length;
    if (state.teams) {
      const wt = L.teamOf(w.color);
      const mates = state.players.filter((p) => L.teamOf(p.color) === wt);
      const myTeam = state.players.some((p, i) => L.teamOf(p.color) === wt && (online() ? (p.type === 'human' && p.id === myId) : p.name === 'You'));
      $('winTitle').textContent = myTeam ? 'Your team wins!' : `${andList(mates.map((p) => p.name))} win!`;
      const teamsOrder = [wt, 1 - wt];
      $('standings').innerHTML = teamsOrder.map((t, i) => {
        const ps = state.players.filter((p) => L.teamOf(p.color) === t);
        return `<li><span class="pair"><span class="dot" style="--c:${HEX[ps[0].color]}"></span><span class="dot" style="--c:${HEX[ps[1].color]}"></span></span><span>${i + 1}. ${esc(andList(ps.map((p) => p.name)))}</span><span>${ps.reduce((a, p) => a + home(p), 0)}/8 home</span></li>`;
      }).join('');
    } else {
      $('winTitle').textContent = (online() ? isMine(state.winner) : w.name === 'You') ? 'You win!' : `${w.name} wins!`;
      $('standings').innerHTML = state.players.slice().sort((a, b) => score(b) - score(a)).map((p, i) =>
        `<li><span class="dot" style="--c:${HEX[p.color]}"></span><span>${i + 1}. ${esc(p.name)}</span><span>${home(p)}/4 home</span></li>`).join('');
    }
    $('winner').hidden = false;
    hud();
    if (celebrate) { Sfx.win(); startConfetti(); }
    $('btnAgain').focus();
  }
  $('btnAgain').addEventListener('click', restart);
  $('btnNew2').addEventListener('click', () => { stopConfetti(); $('winner').hidden = true; if (online()) leaveNet(); openSetup(); });

  let confettiRaf = null;
  function startConfetti() {
    const cv = $('confetti'), ctx = cv.getContext('2d');
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const size = () => { cv.width = innerWidth * dpr; cv.height = innerHeight * dpr; };
    size();
    const cols = [...Object.values(HEX), '#ffffff'];
    const parts = Array.from({ length: 170 }, () => ({
      x: Math.random() * cv.width, y: -Math.random() * cv.height, w: (6 + Math.random() * 8) * dpr, h: (8 + Math.random() * 10) * dpr,
      vy: (2 + Math.random() * 3) * dpr, vx: (Math.random() - 0.5) * 2 * dpr, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.2,
      c: cols[Math.floor(Math.random() * cols.length)],
    }));
    const start = performance.now();
    const frame = (now) => {
      if (cv.width !== innerWidth * dpr) size();
      ctx.clearRect(0, 0, cv.width, cv.height);
      const keep = now - start < 6000;
      for (const p of parts) {
        p.x += p.vx; p.y += p.vy; p.r += p.vr;
        if (p.y > cv.height + 20 && keep) { p.y = -20; p.x = Math.random() * cv.width; }
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); ctx.restore();
      }
      if (keep || parts.some((p) => p.y < cv.height + 20)) confettiRaf = requestAnimationFrame(frame);
    };
    cancelAnimationFrame(confettiRaf);
    confettiRaf = requestAnimationFrame(frame);
  }
  function stopConfetti() {
    cancelAnimationFrame(confettiRaf); confettiRaf = null;
    const cv = $('confetti'); cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
  }

  /* ---------- Setup screen ---------- */
  const DEFAULT_COLORS = { 2: ['red', 'yellow'], 3: ['red', 'green', 'yellow'], 4: ['red', 'green', 'yellow', 'blue'] };
  const CPU_NAMES = ['Robo', 'Chip', 'Bolt'];
  let cfg = { mode: 'cpu', cpu: 1, local: 2, names: { cpu: ['You'], local: [], online: [] }, rows: [] };
  try { const s = JSON.parse(localStorage.getItem(SETUP_KEY)); if (s && s.mode) { cfg = Object.assign(cfg, s); cfg.names = Object.assign({ cpu: ['You'], local: [], online: [] }, s.names); cfg.teams = !!s.teams; } } catch (e) { /* ignore */ }

  const total = () => (cfg.mode === 'cpu' ? 1 + cfg.cpu : cfg.mode === 'online' ? 1 : cfg.local);
  const defaultName = (i) => (cfg.mode === 'cpu' ? (i === 0 ? 'You' : CPU_NAMES[i - 1]) : `Player ${i + 1}`);
  function makeRows() {
    const n = total(), names = cfg.names[cfg.mode] || [];
    cfg.rows = (DEFAULT_COLORS[n] || ['red']).map((color, i) => ({ color, name: names[i] || defaultName(i) }));
  }
  function renderSetup() {
    document.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === cfg.mode)));
    const on = cfg.mode === 'online';
    $('countLabel').hidden = on; $('countSeg').hidden = on; $('onlineBox').hidden = !on;
    $('setupHint').textContent = on
      ? 'Create a game, then send the link to up to 3 friends. Everyone plays on their own phone or laptop.'
      : 'Tap a colour to pick it. Turns go clockwise: red, green, yellow, blue.';
    $('btnStart').textContent = on ? 'Create online game' : 'Start game';
    $('countLabel').textContent = cfg.mode === 'cpu' ? 'Computer players' : 'Players';
    const four = !on && total() === 4;
    $('teamRow').hidden = !four;
    $('teamMode').checked = !!cfg.teams;
    const teamsOn = four && !!cfg.teams;
    if (teamsOn) $('setupHint').textContent = 'Partners sit opposite: red with yellow, green with blue. Pick colours to choose partners.';
    const opts = cfg.mode === 'cpu' ? [1, 2, 3] : [2, 3, 4], val = cfg.mode === 'cpu' ? cfg.cpu : cfg.local;
    $('countSeg').innerHTML = opts.map((n) => `<button type="button" class="seg-btn" role="radio" data-count="${n}" aria-checked="${n === val}">${n}</button>`).join('');
    $('playerRows').innerHTML = cfg.rows.map((r, i) => {
      const who0 = cfg.mode === 'cpu' ? (i === 0 ? 'You' : `Computer ${i}`) : cfg.mode === 'online' ? 'You' : `Player ${i + 1}`;
      const who = teamsOn ? `${who0} · ${teamLabel(r.color)}` : who0;
      return `<div class="prow" style="--c:${HEX[r.color]}">
        <div class="who">${who}</div>
        <input id="pname${i}" maxlength="12" value="${esc(r.name)}" aria-label="${who} name" enterkeyhint="done">
        <div class="chips" role="group" aria-label="${who} colour">${L.COLORS.map((c) =>
          `<button type="button" class="chip" data-row="${i}" data-color="${c}" aria-pressed="${r.color === c}" aria-label="${cap(c)}" style="--c:${HEX[c]}"><span></span></button>`).join('')}</div>
      </div>`;
    }).join('');
  }
  function storeNames() {
    cfg.names[cfg.mode] = cfg.rows.map((r) => r.name);
    try { localStorage.setItem(SETUP_KEY, JSON.stringify({ mode: cfg.mode, cpu: cfg.cpu, local: cfg.local, names: cfg.names, teams: !!cfg.teams })); } catch (e) { /* ignore */ }
  }
  $('setup').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.mode) { storeNames(); cfg.mode = b.dataset.mode; makeRows(); renderSetup(); }
    else if (b.dataset.count) {
      storeNames();
      if (cfg.mode === 'cpu') cfg.cpu = +b.dataset.count; else cfg.local = +b.dataset.count;
      makeRows(); renderSetup();
    } else if (b.dataset.color) {
      const i = +b.dataset.row, c = b.dataset.color, other = cfg.rows.findIndex((r) => r.color === c);
      if (other >= 0 && other !== i) cfg.rows[other].color = cfg.rows[i].color; // swap
      cfg.rows[i].color = c;
      renderSetup();
    }
  });
  $('teamMode').addEventListener('change', () => { cfg.teams = $('teamMode').checked; renderSetup(); });
  $('playerRows').addEventListener('input', (e) => {
    const i = +e.target.id.replace('pname', '');
    if (cfg.rows[i]) cfg.rows[i].name = e.target.value;
  });
  $('btnJoinCode').addEventListener('click', () => {
    const v = $('joinCode').value.trim().toLowerCase();
    const m = v.match(/g-([a-z0-9]{6})/) || v.match(/^([a-z0-9]{6})$/);
    if (!m) { toast('Enter the 6-letter code or paste the link'); return; }
    storeNames();
    const r = cfg.rows[0];
    Sfx.unlock();
    connectNet(m[1], 'guest', r.name.trim() || 'Player 2', r.color, true);
  });
  $('setupForm').addEventListener('submit', (e) => {
    e.preventDefault();
    storeNames();
    if (cfg.mode === 'online') {
      const r = cfg.rows[0], code = randId(6);
      try { location.hash = 'g-' + code; } catch (err) { /* ignore */ }
      Sfx.unlock();
      connectNet(code, 'host', r.name.trim() || 'Player 1', r.color, true);
      return;
    }
    const players = cfg.rows.map((r, i) => ({
      name: r.name.trim() || defaultName(i),
      color: r.color,
      type: cfg.mode === 'cpu' && i > 0 ? 'cpu' : 'human',
    }));
    Sfx.unlock();
    startGame(players, null, { teams: !!cfg.teams && players.length === 4 });
  });
  function openSetup() {
    clearTimeout(timer);
    makeRows(); renderSetup();
    $('btnBack').hidden = !(state && state.phase !== 'over' && !state.online);
    $('setup').hidden = false;
    hud();
  }
  function closeSetup() { $('setup').hidden = true; schedule(); }
  $('btnBack').addEventListener('click', closeSetup);

  /* ---------- Boot ---------- */
  function boot(data) {
    drawBoard();
    showFace(6);
    syncMute();
    let s = data && data.state;
    if (!L.isValidState(s)) s = loadSaved();
    const hc = hashCode();
    const mineOnline = s && s.online && s.players.some((q) => q.id === myId);
    if (s && s.online && (!mineOnline || (hc && hc !== s.online.code))) s = null; // a different online game
    if (s && s.online) {
      state = s;
      buildPieces();
      if (state.dice) showFace(state.dice);
      render();
      const me = state.players.find((q) => q.id === myId);
      connectNet(state.online.code, 'player', me.name, me.color, false);
      if (state.phase === 'over') showWinner(false);
      else { setMsg('Reconnecting to your online game…'); schedule(); }
      return;
    }
    if (hc) {
      if (s && s.phase !== 'over') { state = s; buildPieces(); render(); }
      openJoin(hc);
      return;
    }
    if (s) {
      state = s;
      buildPieces();
      if (state.dice) showFace(state.dice);
      render();
      if (state.phase === 'over') showWinner(false);
      else { setMsg('Welcome back! Your game was saved.'); toast('Game restored'); schedule(); }
    } else {
      openSetup();
    }
  }
  if (hot && hot.ready) hot.ready(boot); else boot((hot && hot.data) || {});
}
