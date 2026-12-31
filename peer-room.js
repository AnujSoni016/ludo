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
    function dropPeer() {
      const p = peer;
      peer = null; hubConn = null; isHub = false;
      conns.clear(); others.clear();
      if (p) { try { p.destroy(); } catch (e) { /* ignore */ } }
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
      dropPeer();
      fire();
      const p = new Peer(hubId, { debug: 0 });
      peer = p;
      p.on('open', (id) => { if (peer !== p) return; isHub = true; label = id; fire(); });
      p.on('connection', (c) => { if (peer === p) serveClient(c); });
      p.on('error', (err) => {
        if (peer !== p) return;
        if (err && err.type === 'unavailable-id') startClient();
        else if (!isHub || !p.open) retry();
      });
      watchServer(p);
    }
    function serveClient(c) {
      c.on('open', () => {
        conns.set(c.peer, c);
        try {
          c.send({ t: 'p', from: label, pres: mine });
          for (const [k, v] of others) if (k !== c.peer) c.send({ t: 'p', from: k, pres: v });
        } catch (e) { /* ignore */ }
      });
      c.on('data', (d) => {
        if (!d || d.t !== 'p' || !okPres(d.pres)) return;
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
      dropPeer();
      const p = new Peer({ debug: 0 });
      peer = p;
      p.on('open', (id) => {
        if (peer !== p) return;
        label = id;
        const c = p.connect(hubId, { reliable: true, serialization: 'json' });
        hubConn = c;
        const t = setTimeout(() => { if (hubConn === c && !c.open) retry(); }, 9000);
        c.on('open', () => { clearTimeout(t); try { c.send({ t: 'p', pres: mine }); } catch (e) { /* ignore */ } fire(); });
        c.on('data', (d) => {
          if (!d) return;
          if (d.t === 'p' && typeof d.from === 'string' && okPres(d.pres)) { if (d.from !== label) { others.set(d.from, d.pres); fire(); } }
          else if (d.t === 'bye' && typeof d.from === 'string') { others.delete(d.from); fire(); }
        });
        const gone = () => { if (hubConn !== c) return; clearTimeout(t); hubConn = null; others.clear(); fire(); retry(); };
        c.on('close', gone);
        c.on('error', gone);
      });
      p.on('error', () => { if (peer === p) retry(); });
      watchServer(p);
    }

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
      leave() { closed = true; clearTimeout(retryT); dropPeer(); return Promise.resolve(); },
    };
  }

  window.PeerRoom = {
    kind: 'peerjs',
    async join(name) { const Peer = await loadLib(); return makeRoom(Peer, name); },
  };
})();
