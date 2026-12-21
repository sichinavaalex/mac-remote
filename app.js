/* Mac Remote — ტელეფონის მხარე */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => document.querySelectorAll(s);

  // GitHub-იდან (https) — დაშიფრული ხიდი; კომპიუტერის მისამართიდან (http) — პირდაპირ
  const cloud = location.protocol === "https:";
  let token;
  if (cloud) {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
    const pick = (s) => { const k = (/(?:^|[#&]k=)([\w-]{43})(?:$|&)/.exec((s || "").trim()) || [])[1]; return k && MacLink.validKey(k) ? k : null; };
    token = pick(location.hash) || pick(localStorage.getItem("mr_key"));
    // გასაღები # -ის შემდეგ რჩება: „Add to Home Screen“ მას ინახავს, GitHub-ს კი არ ეგზავნება
    if (token) {
      localStorage.setItem("mr_key", token);
      if (pick(location.hash) !== token) history.replaceState(null, "", "#k=" + token);
    }
    $("#noToken").classList.add("cloud");
    $("#keyForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const k = pick($("#keyIn").value);
      if (!k) { $("#keyErr").hidden = false; return; }
      localStorage.setItem("mr_key", k); location.hash = "k=" + k; location.reload();
    });
    window.addEventListener("hashchange", () => { const k = pick(location.hash); if (k && k !== token) location.reload(); });
  } else {
    // ტოკენი URL-ში რჩება, რომ „Add to Home Screen“-მა ის შეინახოს
    const qs = new URLSearchParams(location.search);
    token = qs.get("t") || localStorage.getItem("mr_token");
    if (token) localStorage.setItem("mr_token", token);
    if (token && !qs.get("t")) history.replaceState(null, "", "?t=" + encodeURIComponent(token));
  }
  if (!token) { $("#noToken").hidden = false; return; }

  // ── პარამეტრები ──
  const cfg = Object.assign({ sens: 1.8, scroll: 2.2, natural: true, haptic: true },
    JSON.parse(localStorage.getItem("mr_cfg") || "{}"));
  const saveCfg = () => localStorage.setItem("mr_cfg", JSON.stringify(cfg));
  const buzz = (ms = 8) => { if (cfg.haptic && navigator.vibrate) navigator.vibrate(ms); };

  // ── კავშირი ──
  let ws = null, link = null, retry = 0, lastStatus = null, everConnected = false, retryT = 0, connecting = false;
  const isOpen = () => cloud ? !!(link && link.isOpen) : !!(ws && ws.readyState === 1);
  const send = (o) => { if (!isOpen()) return; if (cloud) link.send(o); else ws.send(JSON.stringify(o)); };

  const onOpen = () => {
    retry = 0; everConnected = true; connecting = false;
    $("#dot").className = "dot ok";
    $("#overlay").hidden = true;
    if (cloud) send({ t: "status" });
  };
  const onMsg = (m) => { if (m.t === "status") applyStatus(m); };
  const onClose = (why) => {
    connecting = false;
    $("#dot").className = "dot bad";
    $("#connText").textContent = "კავშირი არ არის";
    if (cloud) {
      $("#ovText").textContent = why === "net"
        ? "ტელეფონს ინტერნეტი არ აქვს. ვცდილობ ხელახლა დაკავშირებას…"
        : "ან კომპიუტერს სძინავს, ან მასზე „ჩართვა“ არ არის გახსნილი. ვცდილობ ხელახლა დაკავშირებას…";
    }
    if (everConnected || cloud) $("#overlay").hidden = false;
    clearTimeout(retryT);
    retryT = setTimeout(connect, Math.min(1000 * 2 ** retry++, 8000));
  };

  function connect() {
    clearTimeout(retryT);
    if (connecting || isOpen()) return;
    if (document.hidden) return;  // ეკრანზე დაბრუნებისას თავიდან დაიწყება
    connecting = true;
    if (cloud) { link = MacLink.connect(token, { open: onOpen, message: onMsg, close: onClose }); return; }
    ws = new WebSocket(`ws://${location.host}/ws?t=${encodeURIComponent(token)}`);
    ws.onopen = onOpen;
    ws.onmessage = (e) => onMsg(JSON.parse(e.data));
    ws.onclose = () => onClose();
    ws.onerror = () => ws.close();
  }
  connect();
  // გვერდზე დაბრუნებისას მაშინვე ხელახლა დაკავშირება
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    retry = 0;
    if (cloud && isOpen() && Date.now() - link.lastRx > 6000) link.close();  // ფონზე ყოფნისას iOS-მა გათიშა
    if (isOpen()) send({ t: "status" }); else connect();
  });
  setInterval(() => {
    if (document.hidden) return;
    if (cloud && isOpen() && Date.now() - link.lastRx > 10000) { link.close(); return; }
    send({ t: "status" });
  }, 3000);

  // ── ტოსტი ──
  let toastT;
  function toast(txt) {
    const t = $("#toast"); t.textContent = txt; t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 2200);
  }

  // ── ჩანართები ──
  $$(".tab").forEach((b) => b.addEventListener("click", () => {
    $$(".tab").forEach((x) => x.classList.toggle("active", x === b));
    $$(".panel").forEach((p) => p.classList.toggle("active", p.id === "p-" + b.dataset.tab));
    if (b.dataset.tab === "kbd") setTimeout(() => $("#typer").focus(), 50);
    else $("#typer").blur();
    send({ t: "status" });
  }));

  // ══════════════════ ტაჩპედი ══════════════════
  const pad = $("#pad"), strip = $("#strip");
  let acc = { dx: 0, dy: 0, sx: 0, sy: 0 }, rafOn = false;
  function flush() {
    rafOn = false;
    if (acc.dx || acc.dy) send({ t: "m", dx: +acc.dx.toFixed(2), dy: +acc.dy.toFixed(2) });
    if (acc.sx || acc.sy) send({ t: "s", dx: +acc.sx.toFixed(2), dy: +acc.sy.toFixed(2) });
    acc = { dx: 0, dy: 0, sx: 0, sy: 0 };
  }
  // ხიდზე (ნელი გზა) მოძრაობებს ვაჯგუფებთ, რომ ბროკერი არ გადაიტვირთოს
  const queue = () => {
    if (rafOn) return;
    rafOn = true;
    if (cloud && link && !link.direct) setTimeout(flush, 40); else requestAnimationFrame(flush);
  };

  let pts = new Map(), startT = 0, moved = 0, maxT = 0, lastTapEnd = 0;
  let dragArmed = false, dragging = false, stripMode = false, lastMoveT = 0;
  let g3 = null;  // სამთითიანი ჟესტის ჯამური გადაადგილება

  const centroid = (list) => {
    let x = 0, y = 0; for (const t of list) { x += t.clientX; y += t.clientY; }
    return { x: x / list.length, y: y / list.length };
  };

  pad.addEventListener("touchstart", (e) => {
    e.preventDefault();
    $("#padHint").classList.add("gone");
    pad.classList.add("touching");
    const now = performance.now();
    if (e.touches.length === 1) {
      startT = now; moved = 0; maxT = 1; lastMoveT = now;
      g3 = null;
      stripMode = e.target === strip || strip.contains(e.target);
      if (stripMode) strip.classList.add("on");
      dragArmed = !stripMode && now - lastTapEnd < 300;  // შეხება + თითის დატოვება
    }
    maxT = Math.max(maxT, e.touches.length);
    if (e.touches.length >= 3 && !g3 && !stripMode) { g3 = { x: 0, y: 0 }; pad.classList.add("gesture"); }
    pts.clear();
    for (const t of e.touches) pts.set(t.identifier, { x: t.clientX, y: t.clientY });
    pts.c = centroid(e.touches);
  }, { passive: false });

  pad.addEventListener("touchmove", (e) => {
    e.preventDefault();
    const now = performance.now();
    const dt = Math.max(now - lastMoveT, 4); lastMoveT = now;
    if (e.touches.length === 1 && !stripMode) {
      const t = e.touches[0], p = pts.get(t.identifier);
      if (!p) { pts.set(t.identifier, { x: t.clientX, y: t.clientY }); return; }
      const dx = t.clientX - p.x, dy = t.clientY - p.y;
      p.x = t.clientX; p.y = t.clientY;
      moved += Math.abs(dx) + Math.abs(dy);
      if (dragArmed && !dragging && moved > 6) {
        dragging = true; pad.classList.add("dragging"); send({ t: "btn", b: "l", s: 1 }); buzz(15);
      }
      // აჩქარება: ნელი მოძრაობა — ზუსტი, სწრაფი — შორს
      const speed = Math.hypot(dx, dy) / dt * 16;
      const g = cfg.sens * (0.6 + Math.min(speed, 30) * 0.1);
      acc.dx += dx * g; acc.dy += dy * g; queue();
    } else if (g3) {
      // სამი თითი: სქროლი არა, მხოლოდ მიმართულებას ვიმახსოვრებთ
      if (e.touches.length >= 3) {
        const c = centroid(e.touches);
        g3.x += c.x - pts.c.x; g3.y += c.y - pts.c.y; pts.c = c;
      }
      moved += 20;
    } else if (e.touches.length >= 2 || stripMode) {
      const c = centroid(e.touches);
      const dx = c.x - pts.c.x, dy = c.y - pts.c.y;
      pts.c = c;
      moved += Math.abs(dx) + Math.abs(dy);
      const dir = cfg.natural ? 1 : -1;
      acc.sy += dy * cfg.scroll * dir;
      if (!stripMode) acc.sx += dx * cfg.scroll * dir;
      queue();
    }
  }, { passive: false });

  function touchEnd(e) {
    e.preventDefault();
    if (e.touches.length > 0) {  // ერთი თითი აიღო, მეორე ჯერ კიდევ დევს
      pts.clear();
      for (const t of e.touches) pts.set(t.identifier, { x: t.clientX, y: t.clientY });
      pts.c = centroid(e.touches);
      return;
    }
    pad.classList.remove("touching");
    strip.classList.remove("on");
    const dur = performance.now() - startT;
    if (g3) {
      pad.classList.remove("gesture");
      const { x, y } = g3; g3 = null;
      const ax = Math.abs(x), ay = Math.abs(y);
      let a = null;
      if (Math.max(ax, ay) > 35) {
        // როგორც მაკის თაჩპედზე: მარცხნივ გაწევა მარჯვენა სივრცეზე გადადის
        a = ay >= ax ? (y < 0 ? "mission" : "apps") : (x < 0 ? "right" : "left");
        send({ t: "mc", a }); buzz(20);
      }
      dragArmed = false; stripMode = false; lastTapEnd = 0;
      return;
    }
    if (dragging) {
      dragging = false; pad.classList.remove("dragging"); send({ t: "btn", b: "l", s: 0 });
    } else if (!stripMode && dur < 260 && moved < 10) {
      if (maxT >= 2) { send({ t: "c", b: "r" }); buzz(12); }
      else { send({ t: "c", b: "l" }); buzz(); lastTapEnd = performance.now(); return; }
    }
    dragArmed = false; stripMode = false;
    lastTapEnd = 0;
  }
  pad.addEventListener("touchend", touchEnd, { passive: false });
  pad.addEventListener("touchcancel", touchEnd, { passive: false });

  // ფიზიკური ღილაკები — დაჭერა/აშვება ცალ-ცალკე (შეიძლება გადათრევისთვის ხელში დაიჭირო)
  $$(".mbtn[data-btn]").forEach((b) => {
    const down = (e) => { e.preventDefault(); b.classList.add("down"); send({ t: "btn", b: b.dataset.btn, s: 1 }); buzz(); };
    const up = (e) => { e.preventDefault(); if (!b.classList.contains("down")) return; b.classList.remove("down"); send({ t: "btn", b: b.dataset.btn, s: 0 }); };
    b.addEventListener("touchstart", down, { passive: false });
    b.addEventListener("touchend", up, { passive: false });
    b.addEventListener("touchcancel", up, { passive: false });
    b.addEventListener("mousedown", down);
    b.addEventListener("mouseup", up);
    b.addEventListener("mouseleave", up);
  });

  // Mission Control: თითით დაჭერაზე მაშინვე (iOS-ის click ზოგჯერ აგვიანებს ან იკარგება)
  const mcBtn = $("#mcBtn");
  mcBtn.addEventListener("touchstart", (e) => { e.preventDefault(); mcBtn.classList.add("down"); }, { passive: false });
  mcBtn.addEventListener("touchend", (e) => {
    e.preventDefault();
    if (!mcBtn.classList.contains("down")) return;
    mcBtn.classList.remove("down");
    send({ t: "mc", a: "mission" }); buzz(15);
  }, { passive: false });
  mcBtn.addEventListener("touchcancel", () => mcBtn.classList.remove("down"));
  mcBtn.addEventListener("click", () => { send({ t: "mc", a: "mission" }); buzz(15); });

  // ══════════════════ კლავიატურა ══════════════════
  const typer = $("#typer");
  let prev = "", composing = false;
  const mods = new Set();

  function takeMods() {
    const m = [...mods]; mods.clear();
    $$(".key.mod").forEach((b) => b.classList.remove("on"));
    return m;
  }
  $$(".key.mod").forEach((b) => b.addEventListener("click", () => {
    const m = b.dataset.mod;
    mods.has(m) ? mods.delete(m) : mods.add(m);
    b.classList.toggle("on", mods.has(m)); buzz();
  }));

  // ტექსტის სხვაობა: ავტოკორექცია/შეცვლაც სწორად გადადის
  function syncText() {
    const cur = typer.value;
    let i = 0;
    const a = [...prev], b = [...cur];
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    const del = a.length - i, add = b.slice(i).join("");
    if (mods.size && add.length === 1 && del === 0) {
      send({ t: "k", k: add.toLowerCase(), m: takeMods() });
      typer.value = prev;  // ბრძანება იყო, არა ტექსტი
      return;
    }
    if (del > 0) send({ t: "k", k: "delete", n: del });
    if (add) send({ t: "txt", v: add });
    prev = cur;
    if (cur.length > 300 || cur.endsWith("\n")) { typer.value = ""; prev = ""; }
  }
  typer.addEventListener("compositionstart", () => (composing = true));
  typer.addEventListener("compositionend", () => { composing = false; syncText(); });
  typer.addEventListener("input", () => { if (!composing) syncText(); });
  typer.addEventListener("keydown", (e) => {
    // ცარიელ ველში ⌫ მაინც უნდა წაშალოს კომპიუტერზე
    if (e.key === "Backspace" && typer.value === "") { send({ t: "k", k: "delete" }); e.preventDefault(); }
  });

  function keyBtn(b) {
    const k = b.dataset.key, m = b.dataset.m ? b.dataset.m.split(",") : takeMods();
    send({ t: "k", k, m }); buzz();
  }
  $$("[data-key]").forEach((b) => b.addEventListener("click", () => keyBtn(b)));

  // ══════════════════ მედია ══════════════════
  $$("[data-mk]").forEach((b) => b.addEventListener("click", () => { send({ t: "mk", k: b.dataset.mk }); buzz(12); }));
  const vol = $("#vol");
  let volDragging = false, volT;
  vol.addEventListener("input", () => {
    volDragging = true; $("#volVal").textContent = vol.value;
    clearTimeout(volT); volT = setTimeout(() => send({ t: "vol", v: +vol.value }), 60);
  });
  vol.addEventListener("change", () => { send({ t: "vol", v: +vol.value }); setTimeout(() => (volDragging = false), 400); });
  $("#muteBtn").addEventListener("click", () => send({ t: "mute", v: !(lastStatus && lastStatus.muted) }));

  // ══════════════════ ტაიმერი ══════════════════
  let minutes = 60, action = "sleep";
  const actionName = { sleep: "ძილი", display: "ეკრანის გამორთვა", shutdown: "გამორთვა" };
  function setMin(v) {
    minutes = Math.max(1, Math.min(600, v));
    $("#minVal").textContent = minutes;
    $$("#presets .chip").forEach((c) => c.classList.toggle("on", +c.dataset.min === minutes));
  }
  $$("#presets .chip").forEach((c) => c.addEventListener("click", () => { setMin(+c.dataset.min); buzz(); }));
  $("#minus").addEventListener("click", () => setMin(minutes - (minutes > 5 ? 5 : 1)));
  $("#plus").addEventListener("click", () => setMin(minutes + (minutes < 5 ? 1 : 5)));
  $$("#actionSeg button").forEach((b) => b.addEventListener("click", () => {
    action = b.dataset.a;
    $$("#actionSeg button").forEach((x) => x.classList.toggle("on", x === b));
  }));
  $("#startTimer").addEventListener("click", () => {
    send({ t: "timer", min: minutes, action, fade: $("#fade").checked }); buzz(20);
    toast(`ტაიმერი ჩაირთო — ${minutes} წთ`);
  });
  $("#cancelTimer").addEventListener("click", () => { send({ t: "timer_cancel" }); toast("ტაიმერი გაუქმდა"); });
  $$("[data-add]").forEach((b) => b.addEventListener("click", () => {
    const add = +b.dataset.add;
    const rem = lastStatus && lastStatus.timer ? lastStatus.timer.remaining : 0;
    if (add < 0 && rem + add * 60 < 60) return toast("ძალიან ცოტა დრო რჩება");
    send({ t: "timer_add", min: add }); buzz();
  }));
  $$("[data-power]").forEach((b) => b.addEventListener("click", () => {
    const a = b.dataset.power;
    if (a === "shutdown" && !confirm("ნამდვილად გამოვრთო კომპიუტერი?")) return;
    send({ t: "power", a }); buzz(25);
    toast(a === "sleep" ? "კომპიუტერი იძინებს…" : a === "display" ? "ეკრანი ითიშება…" : "კომპიუტერი ითიშება…");
  }));

  // ── სტატუსის ჩვენება ──
  let tick = null, timerEndLocal = 0;
  const fmt = (s) => {
    s = Math.max(0, Math.round(s));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    const p = (n) => String(n).padStart(2, "0");
    return h ? `${h}:${p(m)}:${p(x)}` : `${p(m)}:${p(x)}`;
  };
  function renderTimer() {
    const st = lastStatus && lastStatus.timer;
    $("#timerSetup").hidden = !!st;
    $("#timerActive").hidden = !st;
    const banner = $("#timerBanner");
    if (!st) { banner.hidden = true; return; }
    const rem = (timerEndLocal - Date.now()) / 1000;
    $("#remain").textContent = fmt(rem);
    const endAt = new Date(timerEndLocal).toLocaleTimeString("ka-GE", { hour: "2-digit", minute: "2-digit", hour12: false });
    $("#remainSub").textContent = `${actionName[st.action]} · ${endAt}-ზე`;
    const frac = Math.max(0, Math.min(1, rem / st.total));
    $("#ringFg").style.strokeDashoffset = String(326.73 * (1 - frac));
    banner.hidden = $("#p-timer").classList.contains("active");
    banner.className = "banner timer";
    banner.innerHTML = `<span>${actionName[st.action]}</span><b>${fmt(rem)}</b>`;
  }
  // პირდაპირი კავშირი სწრაფია; შუამავლით — შესამჩნევად ნელი
  function showConn() {
    if (!lastStatus) return;
    const slow = cloud && link && link.isOpen && !link.direct;
    $("#connText").innerHTML = `<b>${lastStatus.name}</b>` + (slow ? ` <small class="slow">· ნელი კავშირი</small>` : "");
  }
  setInterval(showConn, 1000);
  function applyStatus(s) {
    lastStatus = s;
    showConn();
    $("#axBanner").hidden = !!s.ax;
    if (s.timer) {
      // სერვერისა და ტელეფონის საათის სხვაობის გათვალისწინებით
      timerEndLocal = Date.now() + s.timer.remaining * 1000;
      if (!tick) tick = setInterval(renderTimer, 1000);
    } else if (tick) { clearInterval(tick); tick = null; }
    renderTimer();
    const noVol = s.vol === null || s.vol === undefined;
    $("#volNote").hidden = !noVol;
    vol.disabled = noVol;
    if (!noVol && !volDragging) { vol.value = s.vol; $("#volVal").textContent = s.muted ? "დადუმებული" : s.vol; }
    if (noVol) $("#volVal").textContent = "—";
    $("#muteBtn").classList.toggle("on", !!s.muted);
  }
  $$(".tab").forEach((b) => b.addEventListener("click", renderTimer));

  // ── პარამეტრების ფანჯარა ──
  const sens = $("#sens"), sc = $("#scrollSp");
  function showCfg() {
    sens.value = cfg.sens; sc.value = cfg.scroll;
    $("#sensVal").textContent = (+cfg.sens).toFixed(1); $("#scrollVal").textContent = (+cfg.scroll).toFixed(1);
    $("#natural").checked = cfg.natural; $("#haptic").checked = cfg.haptic;
  }
  sens.addEventListener("input", () => { cfg.sens = +sens.value; showCfg(); saveCfg(); });
  sc.addEventListener("input", () => { cfg.scroll = +sc.value; showCfg(); saveCfg(); });
  $("#natural").addEventListener("change", (e) => { cfg.natural = e.target.checked; saveCfg(); });
  $("#haptic").addEventListener("change", (e) => { cfg.haptic = e.target.checked; saveCfg(); });
  $("#openSettings").addEventListener("click", () => { showCfg(); $("#sheetBg").hidden = false; });
  $("#closeSettings").addEventListener("click", () => ($("#sheetBg").hidden = true));
  $("#sheetBg").addEventListener("click", (e) => { if (e.target.id === "sheetBg") e.target.hidden = true; });

  // iOS: ორმაგი შეხებით ზუმის აკრძალვა
  document.addEventListener("dblclick", (e) => e.preventDefault());
  document.addEventListener("gesturestart", (e) => e.preventDefault());
})();
