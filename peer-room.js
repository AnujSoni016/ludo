/* Online rooms over PeerJS (WebRTC), for hosting outside claude.ai, e.g. GitHub Pages.
 *
 * Offers the small part of a "room" that app.js uses:
 *   const r = await PeerRoom.join(name);
 *   r.presence(obj); r.onPeers(fn); r.onConnection(fn); r.peers(); r.connected(); r.leave();
 *
 * The first device to arrive claims the PeerJS id derived from the room name and becomes the hub;
 * the others connect to it. Each device's presence object is relayed to everyone. If the hub
 * leaves, the others retry and one of them becomes the new hub, so a refresh never ends a game.
 * PeerJS is loaded only when a room is joined.
 */
(function () {
  'use strict';
  const PEERJS_URL = 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js';
  let loading = null;
  // Optional connection log for debugging: set localStorage 'ludo.debug' to '1'.
  let DEBUG = false;
  try { DEBUG = localStorage.getItem('ludo.debug') === '1'; } catch (e) { /* ignore */ }
  const log = (...a) => { if (!DEBUG) return; (window.__peerlog = window.__peerlog || []).push(Math.round(performance.now()) + ' ' + a.join(' ')); };

  function loadLib() {
    if (window.Peer) return Promise.resolve(window.Peer);
    if (!loading) {
      loading = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = PEERJS_URL;
        s.async = true;
        s.onload = () => (window.Peer ? resolve(window.Peer) : reject(new Error('PeerJS missing')));
        s.onerror = () => { loading = null; s.remove(); reject(new Error('PeerJS failed to load')); };
        document.head.appendChild(s);
      });
    }
    return loading;
  }

  function makeRoom(Peer, name) {
    const hubId = 'ludo-fam-' + name.replace(/[^a-z0-9-]/g, '');
    let peer = null, isHub = false, hubConn = null, retryT = null, closed = false, label = null;
    const conns = new Map();   // hub only: client id -> connection
    const others = new Map();  // label -> presence
    let mine = {};
    let peerSubs = [], connSubs = [], queued = false;

    const isConnected = () => (isHub ? !!(peer && peer.open) : !!(hubConn && hubConn.open));
    const snapshot = () => [
      { peer: label || 'me', isMe: true, sameTab: true, kind: 'viewer', guest: false, by: null, presence: mine },
      ...[...others].map(([k, v]) => ({ peer: k, isMe: false, sameTab: false, kind: 'viewer', guest: false, by: null, presence: v })),
    ];
    function fire() {
      if (queued) return;
      queued = true;
      setTimeout(() => {
        queued = false;
        if (closed) return;
        const ps = snapshot(), c = isConnected();
        peerSubs.forEach((f) => { try { f({ peers: ps, joined: [], left: [], updated: [] }); } catch (e) { console.error(e); } });
        connSubs.forEach((f) => { try { f(c); } catch (e) { console.error(e); } });
      }, 0);
    }
    const okPres = (p) => p && typeof p === 'object' && !Array.isArray(p) && JSON.stringify(p).length < 16000;
    function sendAll(msg, except) {
      for (const [id, c] of conns) if (id !== except && c.open) { try { c.send(msg); } catch (e) { /* closing */ } }
    }

    function retry() {
      if (closed) return;
      clearTimeout(retryT);
      retryT = setTimeout(start, 2000 + Math.random() * 2000);
    }
    /* ---- voice: one audio call per pair of devices ----
     * Only the side with the smaller id places the call, so two devices joining voice at
     * the same moment never ring each other twice. Incoming calls are answered only while
     * this device has joined voice. */
    let localStream = null, streamSubs = [];
    const calls = new Map(); // remote id -> MediaConnection
    const emitStream = (who, s) => streamSubs.forEach((f) => { try { f(who, s); } catch (e) { console.error(e); } });
    function wireCall(call) {
      const who = call.peer;
      const old = calls.get(who);
      if (old && old !== call) { try { old.close(); } catch (e) { /* ignore */ } }
      calls.set(who, call);
      const gone = () => { if (calls.get(who) === call) { calls.delete(who); emitStream(who, null); } };
      call.on('stream', (s) => { if (calls.get(who) === call) emitStream(who, s); });
      call.on('close', gone);
      call.on('error', gone);
      const pc = call.peerConnection;
      if (pc) pc.addEventListener('connectionstatechange', () => { if (['failed', 'closed'].includes(pc.connectionState)) gone(); });
    }
    function closeCalls() {
      for (const [who, c] of calls) { try { c.close(); } catch (e) { /* ignore */ } emitStream(who, null); }
      calls.clear();
    }
    function onIncomingCall(p, call) {
      if (peer !== p) return;
      if (!localStream) { try { call.close(); } catch (e) { /* ignore */ } return; }
      call.answer(localStream);
      wireCall(call);
    }

    function dropPeer() {
      const p = peer;
      closeCalls();
      peer = null; hubConn = null; isHub = false;
      conns.clear(); others.clear();
      if (p) { try { p.destroy(); } catch (e) { /* ignore */ } }
    }
    /** The PeerJS server sometimes never answers a registration: give up after 15 s and retry (slow answers of ~12 s do happen). */
    function openTimeout(p, what) {
      const t = setTimeout(() => { if (peer === p && !p.open && !closed) { log(what + ': server did not answer, retrying'); retry(); } }, 15000);
      p.on('open', () => clearTimeout(t));
      p.on('error', () => clearTimeout(t));
    }
    function watchServer(p) {
      p.on('disconnected', () => {
        if (peer !== p || closed || p.destroyed) return;
        try { p.reconnect(); } catch (e) { retry(); }
      });
    }

    // Try to become the hub; if the id is taken, join as a client.
    function start() {
      if (closed) return;
      log('start: try hub');
      dropPeer();
      fire();
      const p = new Peer(hubId, { debug: 0 });
      peer = p;
      openTimeout(p, 'hub attempt');
      p.on('open', (id) => { if (peer !== p) return; isHub = true; label = id; log('became hub'); fire(); });
      p.on('connection', (c) => { if (peer === p) serveClient(c); });
      p.on('call', (call) => onIncomingCall(p, call));
      p.on('error', (err) => {
        if (peer !== p) return;
        log('hub peer error', err && err.type);
        if (err && err.type === 'unavailable-id') startClient();
        else if (!isHub || !p.open) retry();
      });
      watchServer(p);
    }
    function serveClient(c) {
      log('hub: incoming', c.peer);
      c.on('open', () => {
        log('hub: conn open', c.peer);
        conns.set(c.peer, c);
        try {
          c.send({ t: 'p', from: label, pres: mine });
          for (const [k, v] of others) if (k !== c.peer) c.send({ t: 'p', from: k, pres: v });
        } catch (e) { /* ignore */ }
      });
      c.on('data', (d) => {
        if (!d || d.t !== 'p' || !okPres(d.pres)) return;
        log('hub: got presence from', c.peer, 'seq', d.pres.g && d.pres.g.s ? d.pres.g.s.seq : '-');
        others.set(c.peer, d.pres);
        sendAll({ t: 'p', from: c.peer, pres: d.pres }, c.peer);
        fire();
      });
      const gone = () => {
        if (conns.get(c.peer) !== c) return;
        conns.delete(c.peer); others.delete(c.peer);
        sendAll({ t: 'bye', from: c.peer });
        fire();
      };
      c.on('close', gone);
      c.on('error', gone);
    }
    function startClient() {
      log('start client');
      dropPeer();
      const p = new Peer({ debug: 0 });
      peer = p;
      openTimeout(p, 'client');
      p.on('open', (id) => {
        if (peer !== p) return;
        label = id;
        const c = p.connect(hubId, { reliable: true, serialization: 'json' });
        hubConn = c;
        const t = setTimeout(() => { if (hubConn === c && !c.open) { log('client conn timeout'); retry(); } }, 9000);
        c.on('open', () => { log('client conn open'); lastHeard = Date.now(); clearTimeout(t); try { c.send({ t: 'p', pres: mine }); } catch (e) { /* ignore */ } fire(); });
        c.on('data', (d) => {
          if (!d) return;
          lastHeard = Date.now();
          if (d.h) hubHeals = true;
          if (d.t === 'p' && typeof d.from === 'string' && okPres(d.pres)) { if (d.from !== label) { others.set(d.from, d.pres); fire(); } }
          else if (d.t === 'bye' && typeof d.from === 'string') { others.delete(d.from); fire(); }
        });
        const gone = () => { if (hubConn !== c) return; log('client conn gone'); hubHeals = false; clearTimeout(t); hubConn = null; others.clear(); fire(); retry(); };
        c.on('close', gone);
        c.on('error', gone);
      });
      p.on('call', (call) => onIncomingCall(p, call));
      p.on('error', (err) => { log('client peer error', err && err.type); if (peer === p) retry(); });
      watchServer(p);
    }

    // Self-healing: the hub resends everyone's latest presence every few seconds, so an update lost
    // in transit is repaired; a client that hears nothing for a while treats the link as dead.
    let lastHeard = Date.now(), hubHeals = false; // hubHeals: this hub sends refreshes (older versions did not)
    const healT = setInterval(() => {
      if (closed) { clearInterval(healT); return; }
      if (isHub) {
        for (const [id, c] of conns) {
          if (!c.open) continue;
          try {
            c.send({ t: 'p', from: label, pres: mine, h: 1 });
            for (const [k, v] of others) if (k !== id) c.send({ t: 'p', from: k, pres: v, h: 1 });
          } catch (e) { /* closing */ }
        }
      } else if (hubHeals && hubConn && hubConn.open && Date.now() - lastHeard > 12000) {
        log('client: hub silent, reconnecting');
        const c = hubConn; hubConn = null; others.clear(); fire();
        try { c.close(); } catch (e) { /* ignore */ }
        retry();
      }
    }, 4000);

    start();
    addEventListener('pagehide', () => { if (!closed) dropPeer(); });

    return {
      name,
      presence(patch) {
        mine = Object.assign({}, mine, patch);
        for (const k in patch) if (patch[k] === null) delete mine[k];
        try {
          if (isHub) sendAll({ t: 'p', from: label, pres: mine });
          else if (hubConn && hubConn.open) hubConn.send({ t: 'p', pres: mine });
        } catch (e) { /* channel closing; the next connection sends it */ }
        fire();
        return Promise.resolve();
      },
      onPeers(f) { peerSubs.push(f); fire(); return () => { peerSubs = peerSubs.filter((x) => x !== f); }; },
      onConnection(f) { connSubs.push(f); fire(); return () => { connSubs = connSubs.filter((x) => x !== f); }; },
      peers: snapshot,
      connected: isConnected,
      leave() { closed = true; clearInterval(healT); clearTimeout(retryT); localStream = null; dropPeer(); return Promise.resolve(); },
      media: {
        /** Join voice with a microphone stream, or leave it with null. */
        setStream(s) { localStream = s || null; if (!localStream) closeCalls(); },
        /** Keep a call open with each listed device (those that joined voice), and none with others. */
        ensure(ids) {
          for (const [who, c] of calls) if (!ids.includes(who)) { try { c.close(); } catch (e) { /* ignore */ } calls.delete(who); emitStream(who, null); }
          if (!peer || !peer.open || !localStream) return;
          for (const who of ids) {
            if (calls.has(who) || !(label < who)) continue; // the other side calls us
            const c = peer.call(who, localStream);
            if (c) wireCall(c);
          }
        },
        /** Hear remote audio: fn(id, stream), with stream null when that call ends. */
        onStream(f) { streamSubs.push(f); return () => { streamSubs = streamSubs.filter((x) => x !== f); }; },
      },
    };
  }

  window.PeerRoom = {
    kind: 'peerjs',
    async join(name) { const Peer = await loadLib(); return makeRoom(Peer, name); },
  };
})();
