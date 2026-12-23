(() => {
  "use strict";
  const CFG = window.GAME_CONFIG;
  const A = (p) => "assets/" + p;
  const $ = (id) => document.getElementById(id);
  const LOCAL = location.protocol === "file:" || location.hostname === "localhost" || location.hostname === "127.0.0.1";
  const DEBUG = LOCAL && new URLSearchParams(location.search).get("debug") === "1";

  let SCREENS, ITEMS, TEXTS, ITEM_BY_ID;
  let S = null;
  let forced = null;
  let dialogueOpen = false;
  let autoTimer = null;
  let zoomItem = null;

  function loadJSON(name) {
    const b = window.GAME_BUNDLE && window.GAME_BUNDLE[name];
    if (!b) throw new Error("data/" + name + ".json を読めません（bundle.js もありません）");
    return b;
  }

  function newState() {
    const locks = {};
    for (const [k, l] of Object.entries(SCREENS.locks)) locks[k] = l.kind === "sequence" ? [] : l.initial.slice();
    return { view: CFG.START_VIEW || SCREENS.start, flags: {}, inv: [], sel: null, locks };
  }

  const BGM_GAIN = 0.4, SE_GAIN = 0.8;
  function newAudio(key) {
    try { const a = new Audio(A("sound/" + key + ".mp3")); a.addEventListener("error", () => {}); return a; } catch (e) { return null; }
  }
  function playAudio(a) { try { const p = a.play(); if (p) p.catch(() => {}); } catch (e) {} }
  function setSeVolume(a, v) { a.volume = Math.min(1, SE_GAIN * v); a.muted = v <= 0; }
  const Sound = {
    ch: { bgm: { vol: 0.7, muted: false }, se: { vol: 0.7, muted: false } },
    bgmKey: null, bgmEl: null,
    level(c) { const x = this.ch[c]; return x.muted ? 0 : x.vol; },
    play(key) {
      if (DEBUG) console.log("sound:", key, this.level("se"));
      const v = this.level("se");
      if (!key || v <= 0) return;
      const a = newAudio(key); if (!a) return;
      setSeVolume(a, v); playAudio(a);
    },
    bgm(key) {
      if (DEBUG) console.log("bgm:", key);
      if (key !== this.bgmKey) {
        if (this.bgmEl) this.bgmEl.pause();
        this.bgmKey = key; this.bgmEl = key ? newAudio(key) : null;
        if (this.bgmEl) this.bgmEl.loop = true;
      }
      this.apply();
    },
    trackEl: null,
    startTrack(key) {
      this.stopTrack();
      if (DEBUG) console.log("track:", key, this.level("se"));
      if (!key) return;
      const a = newAudio(key); if (!a) return;
      setSeVolume(a, this.level("se")); this.trackEl = a; playAudio(a);
    },
    stopTrack() { if (this.trackEl) { this.trackEl.pause(); this.trackEl = null; } },
    apply() {
      const vid = $("view-video"), vs = this.level("se");
      vid.volume = vs; vid.muted = vs <= 0;
      if (this.trackEl) setSeVolume(this.trackEl, vs);
      const a = this.bgmEl; if (!a) return;
      const v = this.level("bgm");
      a.volume = Math.min(1, BGM_GAIN * v);
      if (v <= 0) { a.pause(); return; }
      if (a.paused) playAudio(a);
    },
    load() {
      try {
        const s = JSON.parse(localStorage.getItem(CFG.SOUND_KEY));
        const vol01 = (x) => (typeof x === "number" && Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0.7);
        if (s && s.bgm && s.se) for (const c of ["bgm", "se"]) this.ch[c] = { vol: vol01(s[c].vol), muted: !!s[c].muted };
        else if (s && s.vol != null) for (const c of ["bgm", "se"]) this.ch[c] = { vol: vol01(s.vol), muted: !!s.muted };
      } catch (e) {}
    },
    store() { try { localStorage.setItem(CFG.SOUND_KEY, JSON.stringify(this.ch)); } catch (e) {} },
    draw() {
      for (const c of ["bgm", "se"]) {
        const box = $("sound-" + c), v = this.level(c);
        const icon = v <= 0 ? 0 : v <= 1 / 3 ? 1 : v <= 2 / 3 ? 2 : 3;
        box.querySelector(".icon").src = A(`2d/ui4/sound_icon_${icon}.png`);
        box.querySelector(".fill").style.width = Math.round(120 * v) + "px";
        box.querySelector(".knob").style.left = Math.round(46 + 98 * v) + "px";
      }
    },
  };

  const SE_HOTSPOT = {
    "S05D.power": "se_tablet_power",
    "S01C.door": "se_cabinet_open", "S04D.doors": "se_cabinet_open", "S04E.doors": "se_cabinet_open",
    "S01C.door_close": "se_cabinet_open", "S04D.doors_close": "se_cabinet_open", "S04E.doors_close": "se_cabinet_open",
    "S02B.lid": "se_toilet_lid", "S02B.lid_close": "se_toilet_lid",
    "S06E.drawer": "se_drawer_open",
  };
  const SE_USE_OK = {
    "S04C.bottle": "se_cork", "S04C.glass_pour": "se_wine_pour",
    "S04B.turkey": "se_cut_turkey",
    "S07A.hook_bell": "se_put", "S07A.hook_stocking": "se_put", "S07A.hook_candy": "se_put", "S07A.tree_star": "se_put",
    "S07.tree_top": "se_put", "S02A.reindeer": "se_put", "S02A.santa": "se_put",
    "S01E.lock": "se_front_door",
  };
  const SE_USE_FAIL = { "S01E.lock": "se_door_locked" };
  const SE_SAY = { say_locked: "se_locked", say_tree_drawer_locked: "se_locked" };
  const SE_GOTO = { S02: "se_room_door", S03: "se_room_door" };
  const SE_LOCK_STEP = { chest_top: "se_chest_digit", chest_mid: "se_panel", wallbox: "se_panel", lowtable: "se_panel",
                         tablet: "se_tablet_key", bellbox: "se_bell_button" };
  const SE_LOCK_OK = { chest_top: "se_drawer_open", chest_mid: "se_drawer_open", lowtable: "se_drawer_open",
                       wallbox: "se_box_open", bellbox: "se_box_open", tablet: "se_tablet_ok" };
  const SE_LOCK_NG = { tablet: "se_tablet_ng" };
  const SE_FLAG = { lid_open: "se_box_open",
    buche_cut: "se_cut_buche",
    tree_lit: "se_tree_light",
    tree_complete: "se_drawer_open",
  };
  const SE_LOCK_ENTER = "se_ok";
  const NO_ENTER_SE = { tablet: true };
  const VIDEO_SE = { "066_S05D_d2": "se_bell_melody" };
  const PRESS = { enter: "ok", ms: 150, label_dy: 3 };
  const PRESS_FX = {
    bellbox: { image: "renders/overlay/101_S03C_r3_press_{k}.png", label: "ok_label_bellbox.png",
               keys: ["red", "yellow", "green", "orange", "blue", "enter"] },
    chest_top: { image: "renders/overlay/089_S06F_press_{k}.png", label: "ok_label_chest_top.png",
                 keys: ["up_1", "up_2", "up_3", "down_1", "down_2", "down_3", "enter"] },
    chest_mid: { image: "renders/overlay/090_S06G_press_{k}.png", label: "ok_label_chest_mid.png", keys: ["enter"] },
    lowtable: { image: "renders/overlay/070_S05F_press_{k}.png", label: "ok_label_lowtable.png", keys: ["enter"] },
  };
  const pressImage = (P, part) => P.image.split("{k}").join(part === "enter" ? PRESS.enter : part);
  let pressFx = null, pressTimer = null;
  function showPress(lockName, part, then) {
    const P = PRESS_FX[lockName];
    if (!P || !P.keys.includes(part)) { if (then) then(); return; }
    clearTimeout(pressTimer);
    pressFx = { image: pressImage(P, part), label: part === "enter" ? P.label : null, dy: PRESS.label_dy, then: !!then };
    drawLayers(currentVariant());
    pressTimer = setTimeout(() => {
      pressFx = null;
      if (then) then(); else drawLayers(currentVariant());
    }, PRESS.ms);
  }
  const CLOSE_ON_LEAVE = { S01C: ["shoecab_open"], S04D: ["cookcab_open"], S04E: ["countercab_open"],
                           S02B: ["toilet_lid_open"], S06E: ["chest_bottom_open"],
                           S05D: ["tablet_video_playing"] };

  const has = (f) => !!S.flags[f];
  function cond(list) {
    return (list || []).every((c) => (c[0] === "!" ? !has(c.slice(1)) : has(c)));
  }
  function text(key, vars) {
    if (TEXTS && Object.prototype.hasOwnProperty.call(TEXTS, key) && TEXTS[key] === "") return null;
    let t = (TEXTS && TEXTS[key]) || "（セリフ未定）";
    for (const [k, v] of Object.entries(vars || {})) t = t.split("{" + k + "}").join(v);
    if (DEBUG) t += "\n[" + key + "]";
    return t;
  }
  const SAY_MS = 3000;
  const PLAIN_SAY = { say_take_item: true, say_item_detail: true };
  let sayTimer = null;
  function say(key, vars) {
    if (!key) return;
    const t = text(key, vars);
    if (t === null) return;
    const box = $("dialogue-text"); box.textContent = "";
    t.split("\n").forEach((line, i) => {
      if (i) box.appendChild(document.createTextNode("\n"));
      if (line.endsWith("。")) {
        box.appendChild(document.createTextNode(line.slice(0, -1)));
        const k = document.createElement("span"); k.className = "kuten"; k.textContent = "。"; box.appendChild(k);
      } else box.appendChild(document.createTextNode(line));
    });
    $("dialogue").classList.toggle("plain", !!PLAIN_SAY[key]);
    $("dialogue").classList.remove("hidden");
    dialogueOpen = true;
    clearTimeout(sayTimer); sayTimer = setTimeout(closeDialogue, SAY_MS);
  }
  function closeDialogue() { clearTimeout(sayTimer); $("dialogue").classList.add("hidden"); dialogueOpen = false; }

  function currentVariant() {
    const v = SCREENS.views[S.view];
    if (forced) { const f = v.variants.find((x) => x.file === forced); if (f) return f; }
    return v.variants.find((x) => cond(x.when)) || v.variants[v.variants.length - 1];
  }

  function setFlags(list, value = true) { for (const f of list || []) S.flags[f] = value; }

  function afterFlags() {
    if (!has("tree_all_on") && ["tree_stocking_on", "tree_candy_on", "tree_bell_on", "tree_star_on"].every(has)) {
      S.flags.tree_all_on = true;
    }
    if (has("turkey_cut") && has("buche_cut")) removeItem("knife");
  }

  function addItem(id) { if (!S.inv.includes(id)) S.inv.push(id); drawInventory(); }
  function removeItem(id) {
    const i = S.inv.indexOf(id);
    if (i >= 0) { S.inv.splice(i, 1); if (S.sel === id) S.sel = null; drawInventory(); }
  }

  function decodeImage(src) {
    const im = new Image(); im.src = src;
    const p = im.decode ? im.decode() : new Promise((ok) => { im.onload = im.onerror = ok; });
    return p.catch(() => {});
  }
  const viewImage = (v) => A(v.image || ("renders/" + v.file + ".png"));
  const isVideo = (v) => !!(v.image && v.image.endsWith(".mp4"));
  function variantOf(name) {
    const view = SCREENS.views[name]; if (!view) return null;
    return view.variants.find((x) => cond(x.when)) || view.variants[view.variants.length - 1];
  }
  const warmed = new Set();
  function preloadNext(view, v) {
    const nav = view.nav || {}, to = [nav.left, nav.right, nav.back];
    for (const h of v.hotspots || []) {
      const a = h.action || {};
      to.push(a.to, a.goto);
      if (a.type === "lock" && SCREENS.locks[a.lock] && SCREENS.locks[a.lock].on_success) to.push(SCREENS.locks[a.lock].on_success.goto);
    }
    for (const name of to) {
      const nv = name && variantOf(name);
      if (!nv || isVideo(nv)) continue;
      const src = viewImage(nv);
      if (!warmed.has(src)) { warmed.add(src); new Image().src = src; }
    }
  }
  const keepSmall = [];
  function preloadSmall() {
    if (keepSmall.length) return;
    const srcs = new Set();
    for (const P of Object.values(PRESS_FX)) for (const k of P.keys) srcs.add(A(pressImage(P, k)));
    for (const view of Object.values(SCREENS.views)) for (const v of view.variants) for (const L of v.layers || []) {
      if (L.kind === "overlay") { srcs.add(A(L.image)); continue; }
      const lock = SCREENS.locks[L.lock]; if (!lock) continue;
      const vals = [...(lock.values || []), ...Object.values(lock.fixed || {}), ...(lock.kind === "sequence" ? lock.parts || [] : [])];
      for (const x of vals) srcs.add(lockValueImage(L.images, x));
    }
    for (const src of srcs) { const im = new Image(); im.src = src; keepSmall.push(im); }
  }

  let renderSeq = 0;
  function render() {
    clearTimeout(autoTimer);
    const seq = ++renderSeq;
    const view = SCREENS.views[S.view];
    const v = currentVariant();
    const img = $("view-img"), vid = $("view-video");
    if (isVideo(v)) {
      img.classList.add("hidden"); vid.classList.remove("hidden");
      if (vid.getAttribute("src") !== A(v.image)) { vid.src = A(v.image); }
      vid.currentTime = 0; vid.volume = Sound.level("se"); vid.muted = Sound.level("se") <= 0;
      vid.play().catch(() => {});
      Sound.startTrack(VIDEO_SE[v.file]);
      drawLayers(v);
    } else {
      vid.pause();
      const src = viewImage(v);
      Promise.all([...new Set([src, ...layerList(v).map((w) => w.src)])].map(decodeImage)).then(() => {
        if (seq !== renderSeq) return;
        vid.classList.add("hidden"); img.classList.remove("hidden");
        if (img.getAttribute("src") !== src) img.src = src;
        drawLayers(v);
        preloadNext(view, v);
      });
    }
    const nav = view.nav || {};
    $("nav-left").classList.toggle("hidden", !nav.left);
    $("nav-right").classList.toggle("hidden", !nav.right);
    $("nav-back").classList.toggle("hidden", !nav.back);
    const bp = view.back_pos || [492, 654];
    $("nav-back").style.left = bp[0] + "px"; $("nav-back").style.top = bp[1] + "px";
    drawDebug(v);
    if (v.auto && !forced) {
      if (v.auto.after_ms != null) {
        autoTimer = setTimeout(() => {
          for (const f of v.auto.set || []) if (!has(f) && SE_FLAG[f]) Sound.play(SE_FLAG[f]);
          setFlags(v.auto.set); setFlags(v.auto.clear, false); afterFlags();
          render(); if (v.auto.say) say(v.auto.say);
        }, v.auto.after_ms);
      }
    }
  }

  function lockValueImage(tpl, value) { return A(tpl.split("{v}").join(value)); }

  function drawLayers(v) {
    const box = $("view-layers"), want = layerList(v);
    const old = Array.from(box.children), used = new Set(), nodes = new Array(want.length);
    const take = (i, same) => {
      const w = want[i], im = old.find((o) => !used.has(o) && o.dataset.src === w.src && (!same || (o.dataset.x === String(w.x) && o.dataset.y === String(w.y))));
      if (im) { used.add(im); nodes[i] = im; }
    };
    want.forEach((w, i) => take(i, true));
    want.forEach((w, i) => { if (!nodes[i]) take(i, false); });
    for (const o of old) if (!used.has(o)) o.remove();
    want.forEach((w, i) => {
      let im = nodes[i];
      if (!im) { im = document.createElement("img"); im.dataset.src = w.src; im.src = w.src; }
      if (im.dataset.x !== String(w.x)) { im.dataset.x = String(w.x); im.style.left = w.x + "px"; }
      if (im.dataset.y !== String(w.y)) { im.dataset.y = String(w.y); im.style.top = w.y + "px"; }
      if (box.children[i] !== im) box.insertBefore(im, box.children[i] || null);
    });
  }

  function layerList(v) {
    const want = [];
    const addImg = (src, x, y) => want.push({ src, x, y });
    if (pressFx) addImg(A(pressFx.image), 0, 0);
    for (const L of v.layers || []) {
      if (L.kind === "overlay") {
        if (!cond(L.when)) continue;
        let [ox, oy] = L.pos || [0, 0];
        if (pressFx && pressFx.label && L.image.endsWith("/" + pressFx.label)) oy += pressFx.dy;
        addImg(A(L.image), ox, oy);
        continue;
      }
      const lock = SCREENS.locks[L.lock], vals = S.locks[L.lock];
      const put = (value, xy) => addImg(lockValueImage(L.images, value), xy[0], xy[1]);
      if (Array.isArray(L.pos)) L.pos.forEach((xy, i) => put(vals[i], xy));
      else for (const [part, xy] of Object.entries(L.pos)) {
        const i = lock.parts.indexOf(part);
        if (i >= 0) put(vals[i], xy);
        else if (lock.fixed && lock.fixed[part]) put(lock.fixed[part], xy);
      }
    }
    return want;
  }

  function drawInventory() {
    const inv = $("inv"); inv.innerHTML = "";
    for (let k = 0; k < 8; k++) {
      const col = k % 2, row = Math.floor(k / 2);
      const slot = document.createElement("div"); slot.className = "slot";
      slot.style.left = (col === 0 ? 9 : 105) + "px"; slot.style.top = (9 + 93 * row) + "px";
      const id = S.inv[k];
      const fr = document.createElement("img"); fr.className = "frame";
      fr.src = A("2d/ui/" + (id && S.sel === id ? "item_frame_selected_90.png" : "item_frame_normal_90.png"));
      slot.appendChild(fr);
      if (id) {
        const it = ITEM_BY_ID[id];
        const [cx, cy, cw, ch] = it.inventory_crop, [W, H] = it.inventory_size;
        const s = Math.min(78 / cw, 78 / ch) * (it.inventory_scale || 1);
        const box = document.createElement("div"); box.className = "item";
        const pic = document.createElement("div"); pic.className = "pix";
        pic.style.width = W * s + "px"; pic.style.height = H * s + "px";
        pic.style.backgroundImage = `url("${A(it.inventory)}")`; pic.style.backgroundSize = `${W * s}px ${H * s}px`;
        pic.style.left = (39 - (cx + cw / 2) * s) + "px"; pic.style.top = (39 - (cy + ch / 2) * s) + "px";
        box.appendChild(pic); slot.appendChild(box);
        slot.title = it.name;
        slot.addEventListener("click", () => clickItem(id));
      }
      inv.appendChild(slot);
    }
  }

  function busy() {
    if (pressFx && pressFx.then) return true;
    const v = S && currentVariant(); return !!(v && v.auto && v.auto.block && !forced);
  }

  function zoomOpen() { return !$("zoom").classList.contains("hidden"); }
  let zoomAlt = false;
  function openZoom(id) {
    zoomItem = id; zoomAlt = false;
    $("zoom-img").src = A(ITEM_BY_ID[id].zoom); $("zoom").classList.remove("hidden");
  }
  function closeZoom() { $("zoom").classList.add("hidden"); zoomItem = null; }

  function clickItem(id) {
    if (busy()) return;
    if (zoomOpen()) {
      if (zoomItem === id) { Sound.play("se_menu"); closeDialogue(); closeZoom(); return; }
      Sound.play("se_menu"); closeDialogue(); S.sel = id; drawInventory(); openZoom(id); return;
    }
    if (dialogueOpen) { closeDialogue(); return; }
    if (S.sel === id) { Sound.play("se_menu"); openZoom(id); return; }
    S.sel = id; drawInventory();
  }

  function inPoly(x, y, poly) {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  }
  function inMask(m, x, y) {
    if (!m._rows) { m._rows = {}; for (const [yy, a, b] of m.spans) (m._rows[yy] = m._rows[yy] || []).push([a, b]); }
    const px = Math.floor(x / m.scale), py = Math.floor(y / m.scale);
    return (m._rows[py] || []).some(([a, b]) => px >= a && px < b);
  }
  function hits(h, x, y) {
    if (!h.rect) return false;
    const [rx, ry, rw, rh] = h.rect;
    if (x < rx || y < ry || x >= rx + rw || y >= ry + rh) return false;
    if (h.mask) return inMask(h.mask, x, y);
    if (h.poly && !h.padded_to_min && !h.rect_only && h.poly.length >= 3) return inPoly(x, y, h.poly);
    return true;
  }
  function hotspotsAt(x, y) {
    const v = currentVariant();
    return (v.hotspots || []).filter((h) => cond(h.when) && hits(h, x, y));
  }

  function clickView(x, y) {
    if (busy()) return;
    if (dialogueOpen) { closeDialogue(); return; }
    for (const h of hotspotsAt(x, y)) {
      if (doAction(h) !== "next") return;
    }
    if (S.sel) { S.sel = null; drawInventory(); }
  }

  function doAction(h) {
    const a = h.action;
    const where = S.view + "." + h.id;
    if (SE_HOTSPOT[where]) Sound.play(SE_HOTSPOT[where]);
    switch (a.type) {
      case "goto":
        if (SE_GOTO[a.to]) Sound.play(SE_GOTO[a.to]);
        go(a.to);
        if (a.say && !(a.say_unless && has(a.say_unless))) { Sound.play(a.se); say(a.say); }
        return;
      case "say": if (SE_SAY[a.key]) Sound.play(SE_SAY[a.key]); say(a.key); return;
      case "set":
        setFlags(a.set); setFlags(a.clear, false); afterFlags(); render(); if (a.say) say(a.say); return;
      case "take": {
        Sound.play("se_take");
        setFlags(a.set); addItem(a.item); afterFlags(); render();
        openZoom(a.item);
        say(a.say || "say_take_item", { item: ITEM_BY_ID[a.item].name }); return;
      }
      case "use": {
        if (S.sel === a.item) {
          if (SE_USE_OK[where]) Sound.play(SE_USE_OK[where]);
          setFlags(a.set);
          const it = ITEM_BY_ID[a.item];
          if (it.consume === "use") removeItem(a.item);
          else { S.sel = null; drawInventory(); }
          afterFlags();
          if (a.goto) go(a.goto); else render();
          if (a.say) say(a.say);
          return;
        }
        if (a.otherwise === "next") return "next";
        if (SE_USE_FAIL[where]) Sound.play(SE_USE_FAIL[where]);
        if (S.sel && !a.fail_always) { say("say_cannot_use_here"); return; }
        if (a.fail_say) say(a.fail_say);
        return;
      }
      case "lock": lockPress(a.lock, a.part); return;
      case "end": fadeToEnding(); return;
    }
  }

  function go(view) {
    if (view !== S.view) { clearTimeout(pressTimer); pressFx = null; }
    if (view !== S.view && CLOSE_ON_LEAVE[S.view]) setFlags(CLOSE_ON_LEAVE[S.view], false);
    if (view !== S.view) Sound.stopTrack();
    forced = null; S.view = view; closeDialogue(); render();
  }

  function lockPress(name, part) {
    const L = SCREENS.locks[name], vals = S.locks[name];
    if (L.kind === "sequence") {
      const n = L.length || L.answer.length;
      if (part === "enter") {
        Sound.play(SE_LOCK_ENTER);
        const ok = vals.length === L.answer.length && L.answer.every((x, i) => x === vals[i]);
        S.locks[name] = [];
        if (ok) showPress(name, part, () => lockOpen(name, L));
        else { showPress(name, part); Sound.play(SE_LOCK_NG[name]); say(L.on_fail.say); }
        return;
      }
      showPress(name, part);
      if (vals.length >= n) return;
      Sound.play(SE_LOCK_STEP[name]);
      vals.push(part);
      return;
    }
    if (part === "enter") {
      if (!NO_ENTER_SE[name]) Sound.play(SE_LOCK_ENTER);
      const ok = L.answer.every((x, i) => x === vals[i]);
      if (ok) showPress(name, part, () => lockOpen(name, L));
      else { showPress(name, part); Sound.play(SE_LOCK_NG[name]); if (!L.on_fail.keep_input) S.locks[name] = L.initial.slice(); render(); say(L.on_fail.say); }
      return;
    }
    let dir = 1, key = part;
    const m = /^(up|down|tile)_(\d+)$/.exec(part);
    if (m) { dir = m[1] === "down" ? -1 : 1; key = m[2]; }
    const i = L.parts.indexOf(key);
    if (i < 0) return;
    showPress(name, part);
    Sound.play(SE_LOCK_STEP[name]);
    const n = L.values.length, j = L.values.indexOf(vals[i]);
    vals[i] = L.values[(j + dir + n) % n];
    render();
  }
  function lockOpen(name, L) {
    Sound.play(SE_LOCK_OK[name]);
    setFlags(L.on_success.set); afterFlags();
    go(L.on_success.goto);
  }

  function show(id) {
    for (const s of ["title", "game", "ending"]) $(s).classList.toggle("hidden", s !== id);
  }
  function hasSave() { try { return validSave(JSON.parse(localStorage.getItem(CFG.SAVE_KEY))); } catch (e) { return false; } }
  function drawTitle() { $("btn-continue").classList.toggle("disabled", !hasSave()); show("title"); Sound.bgm(null); Sound.stopTrack(); $("view-video").pause(); }
  function startGame(state) {
    S = state; forced = null; closeDialogue(); closeZoom(); $("howto").classList.add("hidden");
    show("game"); drawInventory(); render(); preloadSmall(); Sound.bgm("bgm_game");
  }
  function save() {
    try { localStorage.setItem(CFG.SAVE_KEY, JSON.stringify(S)); } catch (e) { say("say_save_failed"); return; }
    const b = $("btn-save"); setBtnImg(b, "assets/2d/ui5/side_saved");
    setTimeout(() => setBtnImg(b, "assets/2d/ui5/side_save"), CFG.SAVED_MS);
  }
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const isPlain = (o) => o !== null && typeof o === "object" && Object.getPrototypeOf(o) === Object.prototype;
  function validSave(s) {
    if (!isPlain(s)) return false;
    if (typeof s.view !== "string" || !own(SCREENS.views, s.view)) return false;
    if (!Array.isArray(s.inv) || !s.inv.every((id) => typeof id === "string" && own(ITEM_BY_ID, id))) return false;
    if (s.sel != null && !(typeof s.sel === "string" && s.inv.includes(s.sel))) return false;
    if (!isPlain(s.flags)) return false;
    if (s.locks != null) {
      if (!isPlain(s.locks)) return false;
      for (const [k, v] of Object.entries(s.locks)) {
        if (!own(SCREENS.locks, k) || !Array.isArray(v) || !v.every((x) => typeof x === "string")) return false;
      }
    }
    return true;
  }
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(CFG.SAVE_KEY));
      if (!validSave(s)) return;
      Sound.play("se_start");
      const base = newState();
      startGame({ ...base, ...s, locks: { ...base.locks, ...(s.locks || {}) } });
    } catch (e) {}
  }
  function fadeToEnding() {
    const f = $("fade");
    f.classList.remove("hidden", "on"); void f.offsetWidth;
    f.classList.add("on");
    setTimeout(() => { showEnding(); f.classList.add("hidden"); f.classList.remove("on"); }, 1000);
  }
  function showEnding() {
    show("ending"); Sound.bgm("bgm_ending");
    setBtnImg($("btn-share"), "assets/2d/ui3/ending_share");
  }
  async function share() {
    const t = CFG.SHARE_TEXT + "\n" + CFG.SHARE_URL;
    try { await navigator.clipboard.writeText(t); } catch (e) {
      const ta = document.createElement("textarea"); ta.value = t; document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); } catch (e2) {}
      ta.remove();
    }
    const b = $("btn-share"); setBtnImg(b, "assets/2d/ui3/ending_copied");
    clearTimeout(shareTimer);
    shareTimer = setTimeout(() => setBtnImg(b, "assets/2d/ui3/ending_share"), 3000);
  }
  let shareTimer = null;

  function drawDebug(v) {
    if (!DEBUG) return;
    const box = $("debug-boxes"); box.classList.remove("hidden"); box.innerHTML = "";
    const cols = ["#f44", "#4e4", "#49f", "#fd2", "#f6f", "#2ff", "#f92", "#b8f", "#9f9", "#fff"];
    (v.hotspots || []).forEach((h, i) => {
      if (!h.rect) return;
      const d = document.createElement("div"); const c = cols[i % cols.length];
      d.style.left = h.rect[0] + "px"; d.style.top = h.rect[1] + "px"; d.style.width = h.rect[2] + "px"; d.style.height = h.rect[3] + "px";
      d.style.borderColor = c; d.style.opacity = cond(h.when) ? 1 : 0.35;
      const sp = document.createElement("span"); sp.style.color = c; sp.textContent = h.id; d.appendChild(sp); box.appendChild(d);
    });
    const line = document.createElement("div");
    line.style.cssText = "left:0;top:576px;width:1080px;height:0;border:0;border-top:1px dashed #f44";
    box.appendChild(line);
    const fl = Object.keys(S.flags).filter((k) => S.flags[k]);
    $("debug-info").textContent =
      `${S.view} / ${v.file} (No.${v.no})${forced ? " [固定]" : ""}\nlocks: ${JSON.stringify(S.locks)}\nflags: ${fl.join(" ")}\nsel: ${S.sel || "-"}  inv: ${S.inv.join(",")}`;
  }
  function debugJump(q) {
    q = q.trim(); if (!q) return;
    if (SCREENS.views[q]) { forced = null; S.view = q; closeDialogue(); render(); return; }
    for (const [k, v] of Object.entries(SCREENS.views)) {
      const f = v.variants.find((x) => x.file === q || String(x.no) === q.replace(/^0+/, "") || x.file.startsWith(q));
      if (f) { S.view = k; closeDialogue(); render(); forced = f.file; render(); return; }
    }
    alert("見つかりません: " + q);
  }

  function stagePoint(ev) {
    const r = $("stage").getBoundingClientRect(), s = r.width / 1280;
    return [(ev.clientX - r.left) / s, (ev.clientY - r.top) / s];
  }
  function setBtnImg(el, base) { el.dataset.img = base; el.src = base + ".png"; }
  function hoverize(el) {
    el.addEventListener("mouseenter", () => { if (el.dataset.img) el.src = el.dataset.img + "_hover.png"; });
    el.addEventListener("mouseleave", () => { if (el.dataset.img) el.src = el.dataset.img + ".png"; });
  }

  function fit() {
    const s = Math.min(innerWidth / 1280, innerHeight / 720);
    const st = $("stage");
    st.style.transform = `scale(${s})`;
    st.style.left = Math.round((innerWidth - 1280 * s) / 2) + "px"; st.style.top = Math.round((innerHeight - 720 * s) / 2) + "px";
  }

  function centerX(id) { const el = $(id); const f = () => (el.style.left = Math.round((1280 - el.naturalWidth) / 2) + "px"); el.complete ? f() : el.addEventListener("load", f); }

  async function main() {
    fit(); addEventListener("resize", fit);
    SCREENS = loadJSON("screens"); ITEMS = loadJSON("items"); TEXTS = loadJSON("texts");
    ITEM_BY_ID = Object.fromEntries(ITEMS.items.map((i) => [i.id, i]));
    Sound.load(); Sound.draw();
    for (const P of Object.values(PRESS_FX)) for (const k of P.keys) new Image().src = A(pressImage(P, k));
    centerX("title-logo1"); centerX("end-logo1"); centerX("end-logo2");
    document.querySelectorAll(".btn").forEach(hoverize);

    $("btn-start").addEventListener("click", () => { Sound.play("se_start"); startGame(newState()); });
    $("btn-continue").addEventListener("click", load);
    $("hit").addEventListener("click", (ev) => { const [x, y] = stagePoint(ev); clickView(x, y); });
    $("hit").addEventListener("mousemove", (ev) => {
      const [x, y] = stagePoint(ev); $("hit").classList.toggle("pointer", !busy() && hotspotsAt(x, y).length > 0);
    });
    $("dialogue").addEventListener("click", closeDialogue);
    const nav = (d) => () => { if (busy()) return; if (dialogueOpen) { closeDialogue(); return; } go(SCREENS.views[S.view].nav[d]); };
    $("nav-left").addEventListener("click", nav("left"));
    $("nav-right").addEventListener("click", nav("right"));
    $("nav-back").addEventListener("click", nav("back"));
    $("zoom-img").addEventListener("click", () => {
      const it = ITEM_BY_ID[zoomItem];
      if (it && it.zoom_alt) {
        closeDialogue(); zoomAlt = !zoomAlt; $("zoom-img").src = A(zoomAlt ? it.zoom_alt : it.zoom); return;
      }
      if (dialogueOpen) { closeDialogue(); return; }
      if (it && it.zoom_say !== false) say("say_item_detail", { item: it.name });
    });
    $("zoom-close").addEventListener("click", () => { Sound.play("se_menu"); closeDialogue(); closeZoom(); });
    $("view-video").addEventListener("ended", () => {
      const v = currentVariant();
      if (v.auto && v.auto.on_end) { setFlags(v.auto.set); setFlags(v.auto.clear, false); render(); }
    });
    $("btn-save").addEventListener("click", () => { Sound.play("se_menu"); save(); });
    $("btn-howto").addEventListener("click", () => { Sound.play("se_menu"); $("howto").classList.toggle("hidden"); });
    $("howto-close").addEventListener("click", () => { Sound.play("se_menu"); $("howto").classList.add("hidden"); });
    $("btn-share").addEventListener("click", () => { Sound.play("se_take"); share(); });
    $("btn-totitle").addEventListener("click", () => { Sound.play("se_start"); drawTitle(); });
    addEventListener("click", () => Sound.apply());
    addEventListener("keydown", () => Sound.apply());
    let drag = null;
    const setVol = (c, ev) => {
      const [x] = stagePoint(ev); const v = Math.max(0, Math.min(1, (x - 1088 - 46 - 11) / 98));
      Sound.ch[c].vol = v; Sound.ch[c].muted = false; Sound.store(); Sound.draw(); Sound.apply();
    };
    for (const c of ["bgm", "se"]) {
      const box = $("sound-" + c);
      box.querySelector(".icon").addEventListener("click", () => { Sound.ch[c].muted = !Sound.ch[c].muted; Sound.store(); Sound.draw(); Sound.apply(); });
      box.querySelector(".track-hit").addEventListener("mousedown", (ev) => { drag = c; setVol(c, ev); });
    }
    addEventListener("mousemove", (ev) => { if (drag) setVol(drag, ev); });
    addEventListener("mouseup", () => (drag = null));

    if (DEBUG) {
      $("debug-panel").classList.remove("hidden");
      $("debug-go").addEventListener("click", () => debugJump($("debug-jump").value));
      $("debug-jump").addEventListener("keydown", (e) => { if (e.key === "Enter") debugJump($("debug-jump").value); });
      $("debug-all").addEventListener("click", () => {
        if (!S) return;
        const all = new Set();
        for (const v of Object.values(SCREENS.views)) for (const x of v.variants) (x.when || []).forEach((c) => c[0] !== "!" && all.add(c));
        if (Object.values(S.flags).some(Boolean)) S.flags = {}; else all.forEach((f) => (S.flags[f] = true));
        render();
      });
      $("debug-items").addEventListener("click", () => { if (!S) return; S.inv = ITEMS.items.map((i) => i.id); drawInventory(); render(); });
    }
    drawTitle();
  }
  main().catch((e) => { const p = document.createElement("pre"); p.style.color = "#f88"; p.textContent = String(e); document.body.appendChild(p); });
})();
