/* Mac Remote — დაშიფრული კავშირი კომპიუტერთან (GitHub-ის ვერსია).
   ბროკერი მხოლოდ დაშიფრულ ბაიტებს ხედავს; დეტალები — bridge.py-ში. */
(() => {
  "use strict";
  const BROKERS = ["wss://broker.hivemq.com:8884/mqtt", "wss://broker.emqx.io:8084/mqtt"];
  const enc = new TextEncoder(), dec = new TextDecoder();
  const HELLO = 1, WELCOME = 2, DATA = 3;

  const cat = (...a) => {
    const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0));
    let i = 0; for (const x of a) { out.set(x, i); i += x.length; }
    return out;
  };
  const rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
  const b64 = (u) => btoa(String.fromCharCode(...u)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  async function hmac(key, data) {
    const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
  }
  const aes = (raw) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
  async function seal(k, data, aad) {
    const iv = rnd(12);
    return cat(iv, new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, k, data)));
  }
  const open = async (k, box, aad) => new Uint8Array(await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: box.subarray(0, 12), additionalData: aad }, k, box.subarray(12)));

  // ── პატარა MQTT 3.1.1 კლიენტი ──
  const varlen = (n) => { const o = []; do { let d = n % 128; n = n >> 7; o.push(d | (n ? 128 : 0)); } while (n); return new Uint8Array(o); };
  const mstr = (s) => { const b = enc.encode(s); return cat(new Uint8Array([b.length >> 8, b.length & 255]), b); };
  const pkt = (h, body) => cat(new Uint8Array([h]), varlen(body.length), body);

  function mqtt(url, sub, pub, cb) {
    const ws = new WebSocket(url, "mqtt");
    ws.binaryType = "arraybuffer";
    let buf = new Uint8Array(0), ping;
    const tx = (b) => { if (ws.readyState === 1) ws.send(b); };
    ws.onopen = () => tx(pkt(0x10, cat(mstr("MQTT"), new Uint8Array([4, 2, 0, 40]), mstr("p" + b64(rnd(12)).replace(/[-_]/g, "0")))));
    ws.onmessage = (e) => {
      buf = cat(buf, new Uint8Array(e.data));
      for (;;) {
        let n = 0, sh = 0, i = 1, done = false;
        while (i < buf.length) { const d = buf[i++]; n |= (d & 127) << sh; sh += 7; if (!(d & 128)) { done = true; break; } }
        if (!done || buf.length < i + n) return;
        const type = buf[0] >> 4, qos = buf[0] & 6, body = buf.slice(i, i + n);
        buf = buf.slice(i + n);
        if (type === 2) {
          if (body[1] !== 0) return ws.close();
          tx(pkt(0x82, cat(new Uint8Array([0, 1]), mstr(sub), new Uint8Array([0]))));
          ping = setInterval(() => tx(new Uint8Array([0xc0, 0])), 25000);
        } else if (type === 9) cb.ready();
        else if (type === 3) cb.msg(body.slice(2 + (body[0] << 8 | body[1]) + (qos ? 2 : 0)));
      }
    };
    ws.onclose = () => { clearInterval(ping); cb.down(); };
    return { send: (p) => tx(pkt(0x30, cat(mstr(pub), p))), close: () => { ws.onclose = null; clearInterval(ping); ws.close(); } };
  }

  /* connect(keyB64, {open, message, close(reason)}) → {send, close, isOpen, direct, idle} */
  function connect(keyB64, cb) {
    const link = { isOpen: false, direct: false, lastRx: Date.now() };
    const conns = [];
    let dead = false, live = null, sess = null, sid = null, dc = null, pc = null, reached = false;
    let seqTx = 0, seqRx = 0, txQ = Promise.resolve(), rxQ = Promise.resolve();

    const end = (why) => {
      if (dead) return;
      dead = true; link.isOpen = false; link.direct = false;
      clearTimeout(timer); conns.forEach((c) => c.close());
      if (pc) pc.close();
      cb.close(why);
    };
    const timer = setTimeout(() => end(reached ? "mac" : "net"), 9000);
    const got = (text) => {
      link.lastRx = Date.now();
      const m = JSON.parse(text);
      if (m.t === "rtc") pc && pc.signalingState === "have-local-offer" && pc.setRemoteDescription({ type: "answer", sdp: m.sdp }).catch(() => {});
      else cb.message(m);
    };
    const relay = (o) => {
      const data = enc.encode(JSON.stringify(o));
      const head = new Uint8Array(8); new DataView(head.buffer).setUint32(4, ++seqTx);
      txQ = txQ.then(async () => {
        const box = await seal(sess, cat(head, data), cat(enc.encode("u"), sid));
        live.send(cat(new Uint8Array([DATA]), sid, box));
      }).catch(() => {});
    };
    // მოძრაობა სწრაფ არხზე მიდის: დაკარგული პაკეტი არ ელოდება ხელახლა გაგზავნას
    const MOVES = { m: 1, s: 1 };
    let fast = null, tries = 0, rtcT = 0;
    link.send = (o) => {
      if (!link.isOpen) return;
      if (MOVES[o.t] && fast && fast.readyState === "open") fast.send(JSON.stringify(o));
      else if (dc && dc.readyState === "open") dc.send(JSON.stringify(o));
      else relay(o);
    };
    link.close = () => end("user");

    const lost = () => { dc = null; fast = null; link.direct = false; };
    async function direct() {
      clearTimeout(rtcT);
      if (dead || !window.RTCPeerConnection) return;
      tries++;
      if (pc) { pc.close(); lost(); }
      // არ გამოვიდა? ვცდით თავიდან: ჯერ სწრაფად, მერე იშვიათად
      rtcT = setTimeout(() => { if (!link.direct) direct(); }, tries < 4 ? 7000 : 30000);
      try {
        const my = pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
        const ch = my.createDataChannel("c");
        const fch = my.createDataChannel("f", { ordered: false, maxRetransmits: 0 });
        ch.onopen = () => { if (pc === my) { dc = ch; link.direct = true; tries = 0; } };
        ch.onclose = () => { if (pc === my) lost(); };
        ch.onmessage = (e) => got(e.data);
        fch.onopen = () => { if (pc === my) fast = fch; };
        fch.onmessage = (e) => got(e.data);
        my.oniceconnectionstatechange = () => {
          if (pc !== my) return;
          const st = my.iceConnectionState;
          if (st === "failed" || st === "closed") { lost(); clearTimeout(rtcT); rtcT = setTimeout(direct, 2000); }
          else if (st === "disconnected") lost();
        };
        await my.setLocalDescription(await my.createOffer());
        await new Promise((ok) => {
          if (my.iceGatheringState === "complete") return ok();
          my.onicegatheringstatechange = () => my.iceGatheringState === "complete" && ok();
          setTimeout(ok, 2000);
        });
        if (!dead && pc === my) relay({ t: "rtc", sdp: my.localDescription.sdp });
      } catch (e) { /* პირდაპირი გზა არ გამოვიდა — ხიდი რჩება */ }
    }

    (async () => {
      const key = unb64(keyB64);
      const stat = await aes(await hmac(key, enc.encode("static")));
      const id = [...await hmac(key, enc.encode("topic"))].map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 32);
      if (dead) return;
      let down = 0, firstGone = false;
      for (const url of BROKERS) {
        const mySid = rnd(8), cn = rnd(16);
        const c = mqtt(url, `mr/${id}/d`, `mr/${id}/u`, {
          ready: async () => {
            reached = true;
            const box = await seal(stat, enc.encode(JSON.stringify({ cn: b64(cn), ts: Date.now() })), cat(enc.encode("hello"), mySid));
            c.send(cat(new Uint8Array([HELLO]), mySid, box));
          },
          msg: (p) => { rxQ = rxQ.then(() => onMsg(p)).catch(() => {}); },
          down: () => { if (url === BROKERS[0]) firstGone = true; down++; if (live === c || (!live && down === BROKERS.length)) end(reached ? "mac" : "net"); },
        });
        conns.push(c);
        async function onMsg(p) {
          if (dead || p.length < 37 || p.subarray(1, 9).some((x, i) => x !== mySid[i])) return;
          const box = p.subarray(9);
          if (p[0] === WELCOME && !live) {
            const m = JSON.parse(dec.decode(await open(stat, box, cat(enc.encode("welcome"), mySid))));
            if (m.cn !== b64(cn) || live) return;
            // პირველი სიაში ყველაზე სწრაფია: სხვა თუ ადრე მოვიდა, ცოტას ვუცდით მას
            if (url !== BROKERS[0] && !firstGone) {
              await new Promise((ok) => setTimeout(ok, 900));
              if (live) return;
            }
            sess = await aes(await hmac(key, cat(enc.encode("sess"), cn, unb64(m.sn))));
            live = c; sid = mySid;
            clearTimeout(timer);
            conns.filter((x) => x !== c).forEach((x) => x.close());
            link.isOpen = true; link.lastRx = Date.now();
            cb.open(); direct();
          } else if (p[0] === DATA && live === c) {
            const raw = await open(sess, box, cat(enc.encode("d"), mySid));
            const seq = new DataView(raw.buffer, raw.byteOffset).getUint32(4);
            if (seq <= seqRx) return;
            seqRx = seq;
            got(dec.decode(raw.subarray(8)));
          }
        }
      }
    })().catch(() => end("key"));
    return link;
  }

  window.MacLink = { connect, validKey: (k) => { try { return unb64(k).length === 32; } catch (e) { return false; } } };
})();
