import { seedToPhrase, phraseToSeed, looksLikePhrase } from "./seed_phrase.js";
import { POOL_ORDER } from "./engines.js";
import { SCALES, PATCH_MODE_LABELS } from "./scales.js";
import { generatePatch, patchAsDict } from "./patch.js";

const OBX = [0x6f, 0x62, 0x78];
const FAV_KEY = "rnd_seed_lab_js_favorites";
const EXPORT_KEY = "rnd_seed_lab_js_last_export";
const FILTERS_KEY = "rnd_seed_lab_js_filters";

const ICON_HEART =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6.7-4.35-9.33-8.1C.74 10.1 1.5 6.6 4.4 5.15 6.3 4.2 8.55 4.7 10 6.25L12 8.4l2-2.15c1.45-1.55 3.7-2.05 5.6-1.1 2.9 1.45 3.66 4.95 1.73 7.75C18.7 16.65 12 21 12 21z"/></svg>';
/* Material thumbs-up path, rotated 180° → unambiguous thumbs-down */
const ICON_DOWN =
  '<svg class="icon-thumb-down" viewBox="0 0 24 24" aria-hidden="true"><g transform="rotate(180 12 12)"><path d="M1 21h4V9H1v12zm22-11c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z"/></g></svg>';

let midiAccess = null;
let midiOut = null;
let midiIn = null;
let watching = false;
let lastLive = null;
let searchWorkers = [];
let searchRunning = false;
let lastSearchResults = [];
let libraryFilter = "like";
let libraryQuery = "";
let activeSeed = null;
let activeItem = null;
let lastSearchRangeEnd = null;
let auditionBusy = false;

const $ = (id) => document.getElementById(id);
const logEl = $("deviceLog");

function log(msg) {
  const t = new Date().toLocaleTimeString();
  if (logEl) logEl.textContent = `[${t}] ${msg}\n` + logEl.textContent;
}

let toastTimer = null;
function toast(msg) {
  const el = $("toast");
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove("show");
    setTimeout(() => {
      el.hidden = true;
    }, 250);
  }, 2200);
}

const PAGES = ["search", "device", "library", "help"];

function showPage(name) {
  const page = PAGES.includes(name) ? name : "search";
  for (const p of PAGES) {
    const el = $(`page-${p}`);
    if (el) el.hidden = p !== page;
  }
  document.querySelectorAll("[data-nav]").forEach((a) => {
    a.classList.toggle("active", a.dataset.nav === page);
  });
  if (location.hash.replace(/^#/, "") !== page) {
    history.replaceState(null, "", `#${page}`);
  }
}

function bindRouting() {
  const go = () => showPage(location.hash.replace(/^#/, "") || "search");
  window.addEventListener("hashchange", go);
  document.querySelectorAll("[data-nav]").forEach((a) => {
    a.addEventListener("click", (ev) => {
      ev.preventDefault();
      showPage(a.dataset.nav);
    });
  });
  go();
}

function packSeed(u) {
  u = u >>> 0;
  return [
    u & 0x7f,
    (u >> 7) & 0x7f,
    (u >> 14) & 0x7f,
    (u >> 21) & 0x7f,
    (u >> 28) & 0x0f,
  ];
}

function unpackSeed(bytes) {
  const b = [...bytes];
  return (
    ((b[0] & 0x7f) |
      ((b[1] & 0x7f) << 7) |
      ((b[2] & 0x7f) << 14) |
      ((b[3] & 0x7f) << 21) |
      ((b[4] & 0x0f) << 28)) >>>
    0
  );
}

function parseSeed(text) {
  const s = String(text || "").trim().toLowerCase();
  if (!s) throw new Error("empty seed");
  if (looksLikePhrase(s)) return phraseToSeed(s) >>> 0;
  const n = s.startsWith("0x") ? Number.parseInt(s, 16) : Number(s);
  if (!Number.isFinite(n)) throw new Error("bad seed");
  return n >>> 0;
}

function fmtSeed(n) {
  return "0x" + (n >>> 0).toString(16).padStart(8, "0");
}

function phraseFor(seedOrText) {
  try {
    const n =
      typeof seedOrText === "number"
        ? seedOrText >>> 0
        : parseSeed(String(seedOrText));
    return seedToPhrase(n);
  } catch (_) {
    return "";
  }
}

function syncSeedPhrasePreview() {
  const el = $("seedPhrase");
  if (!el) return;
  const raw = ($("seedInput")?.value || "").trim();
  if (!raw) {
    el.textContent = "Type hex or 3 BIP39 words — both forms are the same seed";
    el.classList.add("muted");
    return;
  }
  try {
    const n = parseSeed(raw);
    const hex = fmtSeed(n);
    const ph = seedToPhrase(n);
    // Always show both so hex ↔ phrase is obviously the same value.
    el.innerHTML = `<span class="phrase-line">${ph}</span><span class="hex-line">${hex}</span>`;
    el.classList.remove("muted");
  } catch (_) {
    el.textContent = "Incomplete or invalid — need hex (0x…) or exactly 3 BIP39 words";
    el.classList.add("muted");
  }
}

function sysex(bytes) {
  return { type: "sysex", data: Uint8Array.from(bytes) };
}

function findRndPort(ports) {
  for (const p of ports.values()) {
    if (/RND/i.test(p.name || "")) return p;
  }
  return null;
}

async function connectMidi() {
  if (!navigator.requestMIDIAccess) {
    $("midiStatus").textContent = "Web MIDI unsupported (use Chrome/Edge)";
    $("midiStatus").className = "status warn";
    throw new Error("Web MIDI requires Chromium");
  }
  midiAccess = await navigator.requestMIDIAccess({ sysex: true });
  midiAccess.onstatechange = () => bindPorts();
  bindPorts();
}

function bindPorts() {
  if (!midiAccess) return;
  midiOut = findRndPort(midiAccess.outputs);
  const nextIn = findRndPort(midiAccess.inputs);
  if (midiIn && midiIn !== nextIn) {
    midiIn.onmidimessage = null;
  }
  midiIn = nextIn;
  if (midiIn) midiIn.onmidimessage = onMidiMessage;

  if (midiOut && midiIn) {
    $("midiStatus").textContent = midiOut.name;
    $("midiStatus").className = "status ok";
    log(`connected ${midiOut.name}`);
  } else {
    $("midiStatus").textContent = "RND not found";
    $("midiStatus").className = "status warn";
  }
}

function sendRaw(payload) {
  if (!midiOut) throw new Error("no RND MIDI output — Connect MIDI");
  midiOut.send(payload);
}

function sendUnlock() {
  // 0x11 0 — play-lock=0 + status dump (brief mute)
  sendRaw([0xf0, ...OBX, 0x11, 0x00, 0xf7]);
}

function sendSeed(seed) {
  sendRaw([0xf0, ...OBX, 0x10, ...packSeed(seed), 0xf7]);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function readUiVolume() {
  const v = Number($("ccVol")?.value);
  return Number.isFinite(v) ? v : 100;
}

function readUiReverb() {
  const v = Number($("ccRev")?.value);
  return Number.isFinite(v) ? v : 40;
}

/** Unlocked seed prediction (engines / tempo / scale / tonic from the seed alone). */
function snapshotOrig(seed, item = {}) {
  let patch = null;
  try {
    patch = patchAsDict(generatePatch(parseSeed(seed)));
  } catch (_) {}
  const engines =
    item.engines ||
    (item.tracks || []).map((t) => (typeof t === "string" ? t : t.engine)) ||
    patch?.tracks?.map((t) => t.engine) ||
    [];
  const scaleIdx = item.scale_idx ?? patch?.scale_idx ?? null;
  return {
    tempo_bpm: item.tempo_bpm ?? patch?.tempo_bpm ?? null,
    scale_idx: scaleIdx,
    scale_name:
      item.scale_name ||
      patch?.scale_name ||
      (scaleIdx != null ? SCALE_NAMES[scaleIdx] : null),
    tonic: item.tonic ?? patch?.tonic ?? null,
    patch_mode: item.patch_mode ?? patch?.patch_mode ?? null,
    engines: Array.isArray(engines) ? engines.filter(Boolean) : [],
    play_style:
      item.play_style ??
      ((item.patch_mode ?? patch?.patch_mode) === 2 ? "oneoff" : "loop"),
  };
}

/** Live mix state at heart-time (scale/root/volume/reverb). Tempo is stored for display only. */
function snapshotMods(orig = {}) {
  const scaleFromUi =
    $("ccScale")?.value !== "" && $("ccScale")?.value != null
      ? Number($("ccScale").value)
      : null;
  const tonicFromUi =
    $("ccTonic")?.value !== "" && $("ccTonic")?.value != null
      ? Number($("ccTonic").value)
      : null;
  return {
    scale_idx: lastLive?.scale_idx ?? scaleFromUi ?? orig.scale_idx ?? null,
    tonic: lastLive?.tonic ?? tonicFromUi ?? orig.tonic ?? null,
    volume: readUiVolume(),
    reverb: readUiReverb(),
    tempo_bpm: lastLive?.tempo_bpm ?? orig.tempo_bpm ?? null,
  };
}

function modsDifferFromOrig(orig, mods) {
  if (!orig || !mods) return false;
  if (mods.scale_idx != null && orig.scale_idx != null && mods.scale_idx !== orig.scale_idx)
    return true;
  if (mods.tonic != null && orig.tonic != null && mods.tonic !== orig.tonic) return true;
  // Volume/reverb are mix state — treat non-defaults as a "modif" take
  if (mods.volume != null && mods.volume !== 100) return true;
  if (mods.reverb != null && mods.reverb !== 40) return true;
  return false;
}

function formatModsLabel(mods) {
  if (!mods) return "";
  const bits = [];
  if (mods.scale_idx != null) bits.push(SCALE_NAMES[mods.scale_idx] || `scale ${mods.scale_idx}`);
  if (mods.tonic != null && mods.tonic >= 0 && mods.tonic < 12)
    bits.push(`tonic ${TONIC_NAMES[mods.tonic]}`);
  if (mods.volume != null) bits.push(`vol ${mods.volume}`);
  if (mods.reverb != null && mods.reverb !== 40) bits.push(`rev ${mods.reverb}`);
  if (mods.tempo_bpm != null) bits.push(`${Number(mods.tempo_bpm).toFixed(0)} BPM`);
  return bits.join(" · ");
}

async function applyPlaybackMods(mods) {
  if (!mods) return;
  await sleep(250);
  if (mods.scale_idx != null) {
    const cc = SCALE_CC9[mods.scale_idx] ?? 0;
    await sendCC(1, 9, cc);
    if ($("ccScale")) $("ccScale").value = String(mods.scale_idx);
    if (lastLive) lastLive.scale_idx = mods.scale_idx;
  }
  if (mods.tonic != null) {
    await sendNotePulse(1, 60 + (mods.tonic % 12), 100, 80);
    if ($("ccTonic")) $("ccTonic").value = String(mods.tonic % 12);
    if (lastLive) lastLive.tonic = mods.tonic % 12;
  }
  if (mods.volume != null) {
    await sendCC(volReverbChannels(), 7, mods.volume);
    if ($("ccVol")) {
      $("ccVol").value = String(mods.volume);
      if ($("ccVolVal")) $("ccVolVal").textContent = String(mods.volume);
    }
  }
  if (mods.reverb != null) {
    await sendCC(volReverbChannels(), 91, mods.reverb);
    if ($("ccRev")) {
      $("ccRev").value = String(mods.reverb);
      if ($("ccRevVal")) $("ccRevVal").textContent = String(mods.reverb);
    }
  }
  log(
    `applied mods: ${formatModsLabel(mods) || "—"} (tempo from seed; not set via MIDI)`
  );
}

async function loadAndPlay(seed, { mods = null } = {}) {
  // Proven recipe: unlock → seed → stay disengaged → optional mix mods
  sendUnlock();
  await sleep(350);
  sendSeed(seed);
  const seedStr = fmtSeed(seed);
  log(`sent ${seedStr} (unlock→seed, no engage)`);
  $("seedInput").value = seedStr;
  syncSeedPhrasePreview();
  lastLive = { ...(lastLive || {}), seed: seedStr, engines: lastLive?.engines || [] };
  if (mods) {
    await applyPlaybackMods(mods);
    lastLive = {
      ...lastLive,
      scale_idx: mods.scale_idx ?? lastLive.scale_idx,
      tonic: mods.tonic ?? lastLive.tonic,
      tempo_bpm: mods.tempo_bpm ?? lastLive.tempo_bpm,
    };
  }
  setAudition(seedStr);
  renderLive();
}

function onMidiMessage(ev) {
  const data = ev.data;
  if (!data || data.length < 5 || data[0] !== 0xf0) return;
  // F0 6F 62 78 cmd ... F7
  if (data[1] !== 0x6f || data[2] !== 0x62 || data[3] !== 0x78) return;
  const cmd = data[4];
  const payload = data.slice(5, data.length - (data[data.length - 1] === 0xf7 ? 1 : 0));

  if (cmd === 0x10 && payload.length >= 5) {
    const seed = unpackSeed(payload);
    const seedStr = fmtSeed(seed);
    lastLive = lastLive || {};
    lastLive.seed = seedStr;
    lastLive.engines = [];
    $("seedInput").value = seedStr;
    syncSeedPhrasePreview();
    if (watching) {
      $("watchStatus").textContent = `saw ${seedStr}`;
      $("watchStatus").className = "status ok";
      log(`watch seed ${seedStr}`);
    } else {
      log(`read ${seedStr}`);
    }
    renderLive();
  } else if (cmd === 0x21 && payload.length >= 5) {
    // Device packs BPM float as u16 into 14-bit MIDI (≈ integer BPM)
    const tempo = (payload[1] & 0x7f) | ((payload[2] & 0x7f) << 7);
    lastLive = {
      ...(lastLive || {}),
      seed: lastLive?.seed,
      patch_mode: payload[0],
      tempo_bpm: tempo,
      tonic: payload[3],
      scale_idx: payload[4],
      engines: lastLive?.engines || [],
    };
    renderLive();
  } else if (cmd === 0x22 && payload.length >= 3) {
    const idx = payload[0];
    let name = "";
    for (let i = 3; i < payload.length; i++) {
      if (payload[i] === 0) break;
      name += String.fromCharCode(payload[i]);
    }
    lastLive = lastLive || { engines: [] };
    lastLive.engines = (lastLive.engines || []).filter((e) => e.i !== idx);
    lastLive.engines.push({ i: idx, name });
    lastLive.engines.sort((a, b) => a.i - b.i);
    renderLive();
  }
}

function setRateEnabled(on) {
  for (const id of ["btnLikeNow", "btnDislikeNow"]) {
    const el = $(id);
    if (el) el.disabled = !on;
  }
}

function syncLiveRateButtons() {
  const seed = lastLive?.seed;
  const rating = seed ? favoriteRating(seed) : null;
  const like = $("btnLikeNow");
  const dislike = $("btnDislikeNow");
  if (like) like.classList.toggle("is-on", rating === "like");
  if (dislike) dislike.classList.toggle("is-on", rating === "dislike");
}

function liveScaleName() {
  if (lastLive?.scale_idx == null) return null;
  return SCALE_NAMES[lastLive.scale_idx] || `scale ${lastLive.scale_idx}`;
}

function deviceFavoritePayload() {
  if (!lastLive?.seed) return null;
  return {
    seed: lastLive.seed,
    patch_mode: lastLive.patch_mode,
    tempo_bpm: lastLive.tempo_bpm,
    scale_name: liveScaleName(),
    engines: (lastLive.engines || []).map((e) => e.name),
    source: "device",
  };
}

async function rateLive(rating) {
  const payload = deviceFavoritePayload();
  if (payload) {
    await rateItem(payload, rating);
    return;
  }
  try {
    const seed = fmtSeed(parseSeed($("seedInput").value));
    await rateItem({ seed, source: "manual" }, rating);
  } catch (_) {
    log("no live seed — Read first");
    toast("Read a seed first");
  }
}

function fetchHostPatch(seedStr) {
  try {
    return patchAsDict(generatePatch(parseSeed(seedStr)));
  } catch (_) {
    return null;
  }
}

function renderLive() {
  const root = $("livePatch");
  const panel = $("nowPlaying");
  if (!lastLive?.seed) {
    root.className = "live muted";
    root.textContent = "Read the device to capture the current seed.";
    panel?.classList.add("empty");
    setRateEnabled(false);
    syncLiveRateButtons();
    const badge = $("lockBadge");
    if (badge) badge.hidden = true;
    return;
  }
  panel?.classList.remove("empty");
  setRateEnabled(true);
  syncLiveRateButtons();
  const eng = (lastLive.engines || []).map((e) => `${e.i}:${e.name}`).join(" · ");
  const scale = liveScaleName();
  const tonic =
    lastLive.tonic != null && lastLive.tonic >= 0 && lastLive.tonic < 12
      ? TONIC_NAMES[lastLive.tonic]
      : null;
  const meta = [
    lastLive.tempo_bpm != null ? `${lastLive.tempo_bpm} BPM` : null,
    scale,
    tonic ? `tonic ${tonic}` : null,
    lastLive.patch_mode != null ? `patch ${lastLive.patch_mode}` : null,
    eng || null,
  ]
    .filter(Boolean)
    .join(" · ");
  const phrase = phraseFor(lastLive.seed);
  root.className = "live";
  root.innerHTML = `
    <div class="phrase">${phrase}</div>
    <div class="seed">${lastLive.seed}</div>
    <div class="meta">${meta || "waiting for status…"}</div>
    <div id="lockWarn" class="lock-warn" hidden></div>
  `;
  syncSeedPhrasePreview();
  syncLiveCcFromStatus();
  // Compare device engines to unlocked host prediction (search assumes no locks).
  const seedStr = lastLive.seed;
  const deviceEngines = (lastLive.engines || []).slice().sort((a, b) => a.i - b.i);
  const badge = $("lockBadge");
  if (deviceEngines.length) {
    const host = fetchHostPatch(seedStr);
    const warn = $("lockWarn");
    if (!warn || !host || lastLive?.seed !== seedStr) return;
    const hostEng = (host.tracks || []).map((t) => t.engine);
    const devEng = deviceEngines.map((e) => e.name);
    if (hostEng.length && hostEng.join("|") !== devEng.join("|")) {
      warn.hidden = false;
      warn.innerHTML =
        `<strong>Engines ≠ search prediction</strong> — host (unlocked): ` +
        `<code>${hostEng.join(", ")}</code>. ` +
        `Likely scale/tonic <em>lock</em> from Live controls. Power-cycle RND to clear, then Send again.`;
      if (badge) {
        badge.hidden = false;
        badge.title = `Device: ${devEng.join(", ")} · Expected: ${hostEng.join(", ")}`;
      }
    } else {
      warn.hidden = true;
      warn.textContent = "";
      if (badge) badge.hidden = true;
    }
  } else if (badge) {
    badge.hidden = true;
  }
}

const TONIC_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const SCALE_NAMES = [
  "major",
  "minor",
  "harmonic minor",
  "blues",
  "major pentatonic",
  "minor pentatonic",
  "dorian",
  "phrygian",
  "lydian",
  "mixolydian",
  "locrian",
  "whole tone",
  "double harmonic",
  "hungarian minor",
  "phrygian dominant",
  "hirajoshi",
  "insen",
  "prometheus",
  "octatonic (WT/HT)",
  "persian",
];

// Official CC9 windows (midpoint of each scale band)
const SCALE_CC9 = [
  3, 9, 16, 22, 28, 35, 41, 48, 54, 60, 67, 73, 80, 86, 92, 99, 105, 112, 118, 124,
];

async function sendCC(channel1basedOrList, cc, value) {
  const channels = Array.isArray(channel1basedOrList)
    ? channel1basedOrList
    : [channel1basedOrList];
  if (!midiOut) throw new Error("no RND MIDI output — Connect MIDI");
  for (const channel1based of channels) {
    const ch = (channel1based - 1) & 0x0f;
    midiOut.send([0xb0 | ch, cc & 0x7f, value & 0x7f]);
  }
}

/** Master (ch1) + per-track takeover band (ch2–5). */
function volReverbChannels() {
  return [1, 2, 3, 4, 5];
}

async function sendNotePulse(channel1based, note, vel = 100, ms = 80) {
  if (!midiOut) throw new Error("no RND MIDI output — Connect MIDI");
  const ch = (channel1based - 1) & 0x0f;
  midiOut.send([0x90 | ch, note & 0x7f, vel & 0x7f]);
  setTimeout(() => {
    try {
      midiOut.send([0x80 | ch, note & 0x7f, 0]);
    } catch (_) {}
  }, ms);
}

function fillLiveCcControls() {
  const scaleSel = $("ccScale");
  const tonicSel = $("ccTonic");
  if (!scaleSel || scaleSel.options.length) return;
  SCALE_NAMES.forEach((name, i) => {
    const opt = document.createElement("option");
    opt.value = String(i);
    opt.textContent = name;
    scaleSel.appendChild(opt);
  });
  TONIC_NAMES.forEach((name, i) => {
    const opt = document.createElement("option");
    opt.value = String(i);
    opt.textContent = name;
    tonicSel.appendChild(opt);
  });
}

function syncLiveCcFromStatus() {
  if (!lastLive) return;
  if (lastLive.scale_idx != null && $("ccScale")) {
    $("ccScale").value = String(lastLive.scale_idx);
  }
  if (lastLive.tonic != null && $("ccTonic")) {
    $("ccTonic").value = String(lastLive.tonic);
  }
}

function normalizeSeedKey(seed) {
  try {
    return fmtSeed(typeof seed === "number" ? seed : parseSeed(String(seed)));
  } catch (_) {
    return String(seed || "").toLowerCase();
  }
}

function loadFavorites() {
  try {
    const raw = localStorage.getItem(FAV_KEY);
    const items = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(items)) return [];
    return items.map((it) => ({
      ...it,
      seed: normalizeSeedKey(it.seed),
      rating: it.rating === "dislike" ? "dislike" : it.rating === "like" ? "like" : "like",
    }));
  } catch (_) {
    return [];
  }
}

function persistFavorites(items) {
  localStorage.setItem(FAV_KEY, JSON.stringify(items));
}

function findFavorite(seed) {
  const key = normalizeSeedKey(seed);
  return loadFavorites().find((x) => x.seed === key) || null;
}

function favoriteRating(seed) {
  return findFavorite(seed)?.rating || null;
}

function setAudition(seed, item = null) {
  activeSeed = seed ? normalizeSeedKey(seed) : null;
  activeItem = item || (activeSeed ? findFavorite(activeSeed) : null) || item;
  const bar = $("auditionBar");
  const label = $("auditionSeed");
  if (bar && label) {
    if (activeSeed) {
      bar.hidden = false;
      const list = playlist();
      const idx = list.findIndex((x) => x.seed === activeSeed);
      const pos = idx >= 0 ? `${idx + 1}/${list.length}` : "";
      label.textContent = `${phraseFor(activeSeed)} · ${activeSeed}${pos ? ` · ${pos}` : ""}`;
      bar.classList.remove("muted");
    } else {
      bar.hidden = true;
    }
  }
  document.querySelectorAll(".card.is-active").forEach((el) => {
    el.classList.remove("is-active");
  });
  if (activeSeed) {
    const card = document.querySelector(`.card[data-seed="${activeSeed}"]`);
    card?.classList.add("is-active");
    card?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
}

function playlist() {
  return visibleSearchHits(lastSearchResults);
}

async function auditionAt(index) {
  const list = playlist();
  if (!list.length) {
    toast("No results to audition");
    return;
  }
  const idx = Math.max(0, Math.min(list.length - 1, index));
  const item = list[idx];
  if (auditionBusy) return;
  auditionBusy = true;
  try {
    await loadAndPlay(parseSeed(item.seed));
    setAudition(item.seed, item);
  } finally {
    auditionBusy = false;
  }
}

async function auditionOffset(delta) {
  const list = playlist();
  if (!list.length) {
    toast("No results to audition");
    return;
  }
  let idx = list.findIndex((x) => x.seed === activeSeed);
  if (idx < 0) idx = delta > 0 ? -1 : 0;
  const next = idx + delta;
  if (next < 0) {
    toast("Start of results");
    return;
  }
  if (next >= list.length) {
    toast("End of results — Continue search?");
    $("btnContinue")?.focus();
    return;
  }
  await auditionAt(next);
}

async function resendActive() {
  const seed = activeSeed || lastLive?.seed;
  if (!seed) {
    toast("Nothing to resend — Send a hit first");
    return;
  }
  if (auditionBusy) return;
  auditionBusy = true;
  try {
    await loadAndPlay(parseSeed(seed));
    toast(`Resent ${normalizeSeedKey(seed)}`);
  } finally {
    auditionBusy = false;
  }
}

async function copyText(text, label = "Copied") {
  try {
    await navigator.clipboard.writeText(text);
    toast(label);
  } catch (_) {
    toast("Copy failed");
  }
}

function cardHtml(item, { favorite = false } = {}) {
  const seed = normalizeSeedKey(item.seed);
  const phrase = item.phrase || phraseFor(seed);
  const rating = item.rating || favoriteRating(seed);
  const note = item.note || findFavorite(seed)?.note || "";
  const orig = item.orig || null;
  const mods = item.mods || null;
  const hasMods = !!(item.has_mods || (mods && modsDifferFromOrig(orig || item, mods)));
  const engines = item.engines
    ? Array.isArray(item.engines) && item.engines[0]?.engine
      ? item.engines.map((t) => t.engine).join(", ")
      : Array.isArray(item.engines)
        ? item.engines.join(", ")
        : ""
    : (item.tracks || []).map((t) => t.engine).join(", ");
  const n =
    item.track_count != null
      ? item.track_count
      : (item.tracks || item.engines || []).length || null;
  const tempo =
    (orig?.tempo_bpm ?? item.tempo_bpm) != null
      ? `${Number(orig?.tempo_bpm ?? item.tempo_bpm).toFixed(1)} BPM`
      : "";
  const mode = (orig?.patch_mode ?? item.patch_mode) != null
    ? `patch ${orig?.patch_mode ?? item.patch_mode}`
    : "";
  const play =
    item.play_style === "oneoff" || item.patch_mode === 2 || orig?.play_style === "oneoff"
      ? "one-off"
      : item.play_style === "loop" ||
          orig?.play_style === "loop" ||
          (item.patch_mode != null && item.patch_mode !== 2)
        ? "loop"
        : "";
  const scale = (orig?.scale_name || item.scale_name)
    ? `scale ${orig?.scale_name || item.scale_name}`
    : "";
  const tracks = n != null ? `${n} track${n === 1 ? "" : "s"}` : "";
  const rateBadge =
    rating === "like" ? "liked" : rating === "dislike" ? "disliked" : "";
  const active = activeSeed === seed ? " is-active" : "";
  const noteEsc = String(note).replace(/"/g, "&quot;");
  const engList = engines || (orig?.engines || []).join(", ");
  const predict =
    engList ||
    (() => {
      try {
        return patchAsDict(generatePatch(parseSeed(seed)))
          .tracks.map((t) => t.engine)
          .join(", ");
      } catch (_) {
        return "";
      }
    })();
  const modsLine = hasMods && mods ? formatModsLabel(mods) : "";
  const sendBtns = favorite
    ? hasMods
      ? `<button type="button" data-act="send-orig" title="Seed only (unlocked)">Orig</button>
         <button type="button" data-act="send-mod" title="Seed + scale/root/volume as hearted">Modif</button>`
      : `<button type="button" data-act="send-orig">Send</button>`
    : `<button type="button" data-act="send">Send</button>`;
  return `
    <article class="card ${rateBadge}${active}" data-seed="${seed}">
      <div class="seed-block">
        <div class="phrase">${phrase}</div>
        <div class="seed">${seed}</div>
      </div>
      <div class="meta">${[play, scale, tracks, tempo, mode, predict ? `engines ${predict}` : ""].filter(Boolean).join(" · ")}</div>
      ${
        modsLine
          ? `<div class="meta mods-meta"><span class="mods-tag">modif</span> ${modsLine}</div>`
          : ""
      }
      ${
        favorite
          ? `<label class="note-field"><span class="sr-only">Note</span>
              <input type="text" class="note-input" data-act="note" value="${noteEsc}" placeholder="Add a note…" /></label>`
          : ""
      }
      <div class="actions">
        <div class="rate">
          <button type="button" class="icon-btn ${rating === "like" ? "is-on" : ""}" data-act="like" title="Like (L)" aria-label="Like">${ICON_HEART}</button>
          <button type="button" class="icon-btn ${rating === "dislike" ? "is-on" : ""}" data-act="dislike" title="Dislike (D)" aria-label="Dislike">${ICON_DOWN}</button>
        </div>
        ${sendBtns}
        <button type="button" class="ghost" data-act="copy" title="Copy phrase">Copy</button>
        ${favorite ? `<button type="button" class="ghost" data-act="del">Remove</button>` : ""}
      </div>
    </article>`;
}

function bindCardActions(root, getItem) {
  root.querySelectorAll(".card").forEach((el) => {
    el.addEventListener("click", async (ev) => {
      const noteInput = ev.target.closest("input.note-input");
      if (noteInput) return;
      const btn = ev.target.closest("button[data-act]");
      if (!btn) return;
      const seed = el.dataset.seed;
      const item = getItem(seed);
      const act = btn.dataset.act;
      try {
        if (act === "send" || act === "send-orig") {
          await loadAndPlay(parseSeed(seed));
          setAudition(seed, item);
          toast(`Sent orig ${seed}`);
        }
        if (act === "send-mod") {
          const mods = item?.mods || snapshotMods(item?.orig || {});
          await loadAndPlay(parseSeed(seed), { mods });
          setAudition(seed, item);
          toast(`Sent modif ${seed}`);
        }
        if (act === "copy") {
          await copyText(`${phraseFor(seed)} ${seed}`, "Phrase + hex copied");
        }
        if (act === "like" && item) await rateItem(item, "like");
        if (act === "dislike" && item) await rateItem(item, "dislike", { advance: true });
        if (act === "del") await deleteFavorite(seed);
      } catch (e) {
        log(String(e.message || e));
        toast(String(e.message || e));
      }
    });
    const noteEl = el.querySelector("input.note-input");
    if (noteEl) {
      noteEl.addEventListener("change", () => {
        const seed = el.dataset.seed;
        const item = getItem(seed) || { seed };
        saveNote(seed, noteEl.value, item);
      });
      noteEl.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          noteEl.blur();
        }
      });
    }
  });
}

function saveNote(seed, note, item = {}) {
  const key = normalizeSeedKey(seed);
  const existing = findFavorite(key);
  const rating = existing?.rating || "like";
  upsertFavorite(
    {
      ...existing,
      ...item,
      seed: key,
      note: String(note || "").trim(),
    },
    rating
  );
  toast(note?.trim() ? "Note saved" : "Note cleared");
  renderFavorites(loadFavorites());
}

function upsertFavorite(item, rating, { captureMods = false } = {}) {
  const seed = normalizeSeedKey(item.seed || lastLive?.seed);
  if (!seed) throw new Error("seed required");
  const existing = findFavorite(seed);
  const orig = item.orig || existing?.orig || snapshotOrig(seed, item);
  // Capture live mix only when hearting/disliking — not on note edits.
  let mods = existing?.mods || null;
  if (captureMods) mods = snapshotMods(orig);
  else if (item.mods !== undefined) mods = item.mods;
  const hasMods = modsDifferFromOrig(orig, mods);
  const engines =
    orig.engines?.length
      ? orig.engines
      : item.engines ||
        (item.tracks || []).map((t) => (typeof t === "string" ? t : t.engine)) ||
        (lastLive?.engines || []).map((e) => e.name) ||
        existing?.engines ||
        [];
  const body = {
    seed,
    phrase: item.phrase || existing?.phrase || phraseFor(seed),
    label: item.label ?? existing?.label,
    patch_mode: orig.patch_mode ?? item.patch_mode ?? existing?.patch_mode ?? null,
    tempo_bpm: orig.tempo_bpm ?? item.tempo_bpm ?? existing?.tempo_bpm ?? null,
    scale_name: orig.scale_name || item.scale_name || existing?.scale_name || null,
    scale_idx: orig.scale_idx ?? item.scale_idx ?? existing?.scale_idx ?? null,
    tonic: orig.tonic ?? item.tonic ?? existing?.tonic ?? null,
    engines: Array.isArray(engines) ? engines.filter(Boolean) : [],
    play_style:
      orig.play_style ??
      item.play_style ??
      existing?.play_style ??
      (orig.patch_mode === 2 ? "oneoff" : "loop"),
    orig,
    mods,
    has_mods: hasMods,
    source: item.source || existing?.source || "ui",
    note: item.note != null ? item.note : existing?.note || "",
    rating,
    saved_at: new Date().toISOString(),
  };
  const items = loadFavorites().filter((x) => x.seed !== seed);
  items.unshift(body);
  persistFavorites(items);
  return body;
}

async function rateItem(item, rating, { advance = false } = {}) {
  const seed = normalizeSeedKey(item.seed || lastLive?.seed);
  const existing = findFavorite(seed);
  let nextItem = null;
  if (advance && rating === "dislike") {
    const list = playlist();
    const idx = list.findIndex((x) => x.seed === seed);
    if (idx >= 0 && idx + 1 < list.length) nextItem = list[idx + 1];
  }
  if (existing && existing.rating === rating) {
    await deleteFavorite(seed);
    toast(rating === "like" ? "Removed like" : "Removed dislike");
    refreshAfterRate();
    return;
  }
  const body = upsertFavorite({ ...item, seed }, rating, { captureMods: true });
  log(`${rating} ${body.seed} → library`);
  const modHint = body.has_mods ? " (orig + modif saved)" : "";
  toast(
    rating === "like" ? `Liked ${body.seed}${modHint}` : `Disliked ${body.seed}`
  );
  refreshAfterRate();
  if (nextItem) {
    if (auditionBusy) return;
    auditionBusy = true;
    try {
      await loadAndPlay(parseSeed(nextItem.seed));
      setAudition(nextItem.seed, nextItem);
    } finally {
      auditionBusy = false;
    }
  } else if (advance && rating === "dislike") {
    toast("End of results — try Continue");
  }
}

async function deleteFavorite(seed) {
  const key = normalizeSeedKey(seed);
  const items = loadFavorites().filter((x) => x.seed !== key);
  persistFavorites(items);
  refreshAfterRate();
}

function refreshAfterRate() {
  updateLibCount();
  renderFavorites(loadFavorites());
  if (lastSearchResults.length) renderResults(lastSearchResults, { force: true });
  syncLiveRateButtons();
  if (activeSeed) setAudition(activeSeed, activeItem);
}

function updateLibCount() {
  const el = $("libCount");
  if (!el) return;
  const n = loadFavorites().filter((x) => x.rating === "like").length;
  if (n > 0) {
    el.hidden = false;
    el.textContent = String(n);
  } else {
    el.hidden = true;
  }
}

function updateExportStamp() {
  const el = $("exportStamp");
  if (!el) return;
  const raw = localStorage.getItem(EXPORT_KEY);
  if (!raw) {
    el.textContent = "Last export: never";
    return;
  }
  try {
    const d = new Date(raw);
    el.textContent = `Last export: ${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  } catch (_) {
    el.textContent = "Last export: never";
  }
}

function renderFavorites(allItems) {
  const root = $("favorites");
  if (!root) return;
  updateLibCount();
  const q = libraryQuery.trim().toLowerCase();
  let items =
    libraryFilter === "all"
      ? allItems
      : allItems.filter((it) => it.rating === libraryFilter);
  if (q) {
    items = items.filter((it) => {
      const hay = [
        it.seed,
        it.phrase,
        it.scale_name,
        it.note,
        ...(it.engines || []),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }
  if (!allItems.length) {
    root.innerHTML = `<div class="muted library-empty">Heart a seed from Search or Device to keep it. Thumb down to mark a pass.</div>`;
    return;
  }
  if (!items.length) {
    root.innerHTML = `<div class="muted library-empty">${q ? "No matches for this filter." : "Nothing in this filter yet."}</div>`;
    return;
  }
  root.innerHTML = items.map((it) => cardHtml(it, { favorite: true })).join("");
  const map = Object.fromEntries(allItems.map((i) => [i.seed, i]));
  bindCardActions(root, (s) => map[s]);
}

let _resultsSig = "";

function visibleSearchHits(items) {
  const hide = $("hideRated")?.checked;
  if (!hide) return items;
  return items.filter((it) => !favoriteRating(it.seed));
}

function renderResults(items, { force = false } = {}) {
  const root = $("results");
  const normalized = items.map((it) => ({
    ...it,
    seed: normalizeSeedKey(it.seed),
  }));
  lastSearchResults = normalized;
  const visible = visibleSearchHits(normalized);
  const hide = !!$("hideRated")?.checked;
  const sig =
    visible.map((i) => i.seed).join("|") +
    "::" +
    visible.map((i) => favoriteRating(i.seed) || "").join(",") +
    `::h${hide ? 1 : 0}`;
  if (!force && sig === _resultsSig) return;
  const oldSeeds = new Set(
    (_resultsSig.split("::")[0] || "").split("|").filter(Boolean)
  );
  _resultsSig = sig;
  if (!normalized.length) {
    root.innerHTML = `<div class="muted library-empty">No hits yet — loosen filters or raise scan limit.</div>`;
    return;
  }
  if (!visible.length) {
    root.innerHTML = `<div class="muted library-empty">All ${normalized.length} hit${normalized.length === 1 ? "" : "s"} already rated — uncheck “Hide already rated” to see them.</div>`;
    return;
  }
  root.innerHTML = visible
    .map((it) => {
      const html = cardHtml(it);
      return oldSeeds.has(it.seed)
        ? html
        : html.replace('class="card', 'class="card is-new');
    })
    .join("");
  const map = Object.fromEntries(normalized.map((i) => [i.seed, i]));
  bindCardActions(root, (s) => map[s]);
  if (activeSeed) setAudition(activeSeed, activeItem);
}

async function refreshFavorites() {
  renderFavorites(loadFavorites());
  updateExportStamp();
}

function exportLibrary() {
  const items = loadFavorites();
  const exportedAt = new Date().toISOString();
  const payload = {
    version: 1,
    app: "seed-lab-js",
    exported_at: exportedAt,
    items,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json",
  });
  const a = document.createElement("a");
  const stamp = exportedAt.slice(0, 10);
  a.href = URL.createObjectURL(blob);
  a.download = `seed-lab-library-${stamp}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  localStorage.setItem(EXPORT_KEY, exportedAt);
  updateExportStamp();
  toast(`Exported ${items.length} seed${items.length === 1 ? "" : "s"}`);
}

async function importLibraryFile(file) {
  const text = await file.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch (_) {
    throw new Error("Invalid JSON");
  }
  const incoming = Array.isArray(data) ? data : data.items;
  if (!Array.isArray(incoming)) throw new Error("No items array in file");
  const cleaned = incoming
    .map((it) => {
      if (!it || it.seed == null) return null;
      try {
        return {
          ...it,
          seed: normalizeSeedKey(it.seed),
          phrase: it.phrase || phraseFor(it.seed),
          rating: it.rating === "dislike" ? "dislike" : "like",
          source: it.source || "import",
          saved_at: it.saved_at || new Date().toISOString(),
        };
      } catch (_) {
        return null;
      }
    })
    .filter(Boolean);
  if (!cleaned.length) throw new Error("No valid seeds in file");

  const bySeed = new Map(loadFavorites().map((x) => [x.seed, x]));
  let added = 0;
  let updated = 0;
  for (const it of cleaned) {
    if (bySeed.has(it.seed)) updated += 1;
    else added += 1;
    bySeed.set(it.seed, { ...bySeed.get(it.seed), ...it });
  }
  // Keep liked/imported near top: imported batch first
  const merged = [...cleaned.map((it) => bySeed.get(it.seed))];
  const rest = [...bySeed.values()].filter(
    (x) => !cleaned.some((c) => c.seed === x.seed)
  );
  persistFavorites([...merged, ...rest]);
  renderFavorites(loadFavorites());
  if (lastSearchResults.length) renderResults(lastSearchResults, { force: true });
  syncLiveRateButtons();
  toast(`Import: +${added} new, ${updated} updated`);
  log(`imported library (+${added} / ${updated} updated)`);
}

function bindLibraryToolbar() {
  document.querySelectorAll(".filter-tab").forEach((btn) => {
    btn.classList.toggle("is-on", btn.dataset.filter === libraryFilter);
    btn.onclick = () => {
      libraryFilter = btn.dataset.filter || "like";
      document.querySelectorAll(".filter-tab").forEach((b) => {
        b.classList.toggle("is-on", b === btn);
      });
      renderFavorites(loadFavorites());
    };
  });
  const qEl = $("libQuery");
  if (qEl) {
    qEl.oninput = () => {
      libraryQuery = qEl.value || "";
      renderFavorites(loadFavorites());
    };
  }
  $("btnExportLib").onclick = () => exportLibrary();
  $("btnImportLib").onclick = () => $("importFile").click();
  $("btnClearDisliked")?.addEventListener("click", () => {
    const items = loadFavorites();
    const disliked = items.filter((x) => x.rating === "dislike");
    if (!disliked.length) {
      toast("No disliked seeds");
      return;
    }
    if (!confirm(`Remove ${disliked.length} disliked seed${disliked.length === 1 ? "" : "s"}?`))
      return;
    persistFavorites(items.filter((x) => x.rating !== "dislike"));
    renderFavorites(loadFavorites());
    if (lastSearchResults.length) renderResults(lastSearchResults, { force: true });
    toast(`Cleared ${disliked.length} disliked`);
  });
  $("importFile").onchange = async (ev) => {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (!file) return;
    try {
      await importLibraryFile(file);
    } catch (e) {
      toast(String(e.message || e));
      log(String(e.message || e));
    }
  };
}

function terminateSearchWorkers() {
  for (const w of searchWorkers) {
    try {
      w.terminate();
    } catch (_) {}
  }
  searchWorkers = [];
}

function isTypingTarget(el) {
  if (!el) return false;
  const tag = el.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    el.isContentEditable
  );
}

function bindKeyboard() {
  window.addEventListener("keydown", (ev) => {
    if (isTypingTarget(ev.target)) return;
    const key = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;

    if (key === "j" || key === "ArrowDown") {
      ev.preventDefault();
      auditionOffset(1).catch((e) => log(String(e.message || e)));
      return;
    }
    if (key === "k" || key === "ArrowUp") {
      ev.preventDefault();
      auditionOffset(-1).catch((e) => log(String(e.message || e)));
      return;
    }
    if (key === " " || key === "Spacebar") {
      ev.preventDefault();
      resendActive().catch((e) => log(String(e.message || e)));
      return;
    }
    if (key !== "l" && key !== "d") return;
    ev.preventDefault();
    const seed = activeSeed || lastLive?.seed;
    if (!seed) {
      toast("Send or read a seed first");
      return;
    }
    const item =
      activeItem ||
      lastSearchResults.find((x) => x.seed === normalizeSeedKey(seed)) ||
      deviceFavoritePayload() ||
      findFavorite(seed) ||
      { seed };
    rateItem(item, key === "l" ? "like" : "dislike", {
      advance: key === "d",
    }).catch((e) => log(String(e.message || e)));
  });
}

function excludeSeedsForScan() {
  const hide = !!$("hideRated")?.checked;
  const out = [];
  for (const it of loadFavorites()) {
    if (it.rating === "dislike" || (hide && it.rating === "like")) {
      try {
        out.push(parseSeed(it.seed));
      } catch (_) {}
    }
  }
  return out;
}

function collectFilters() {
  return {
    engine: $("engine").value,
    engineMatch: $("engineMatch").value,
    scale: $("scale").value,
    playStyle: $("playStyle").value,
    mode: $("mode").value,
    tempoMin: $("tempoMin").value,
    tempoMax: $("tempoMax").value,
    tracksMin: $("tracksMin").value,
    tracksMax: $("tracksMax").value,
    startSeed: $("startSeed").value,
    limit: $("limit").value,
    maxResults: $("maxResults").value,
    hideRated: !!$("hideRated")?.checked,
  };
}

function persistFilters() {
  try {
    localStorage.setItem(FILTERS_KEY, JSON.stringify(collectFilters()));
  } catch (_) {}
}

function restoreFilters() {
  try {
    const raw = localStorage.getItem(FILTERS_KEY);
    if (!raw) return;
    const f = JSON.parse(raw);
    const set = (id, v) => {
      if (v == null || !$(id)) return;
      if ($(id).type === "checkbox") $(id).checked = !!v;
      else $(id).value = String(v);
    };
    set("engine", f.engine);
    set("engineMatch", f.engineMatch);
    set("scale", f.scale);
    set("playStyle", f.playStyle);
    set("mode", f.mode);
    set("tempoMin", f.tempoMin);
    set("tempoMax", f.tempoMax);
    set("tracksMin", f.tracksMin);
    set("tracksMax", f.tracksMax);
    set("startSeed", f.startSeed);
    set("limit", f.limit);
    set("maxResults", f.maxResults);
    if (typeof f.hideRated === "boolean" && $("hideRated")) {
      $("hideRated").checked = f.hideRated;
    }
  } catch (_) {}
}

function bindLogToggle() {
  const pane = $("logPane");
  const show = $("btnShowLog");
  const hide = $("btnHideLog");
  const layout = document.querySelector(".device-layout");
  show?.addEventListener("click", () => {
    if (pane) pane.hidden = false;
    if (show) show.hidden = true;
    layout?.classList.add("with-log");
  });
  hide?.addEventListener("click", () => {
    if (pane) pane.hidden = true;
    if (show) show.hidden = false;
    layout?.classList.remove("with-log");
  });
}

function loadMeta() {
  const eng = $("engine");
  for (const e of POOL_ORDER) {
    const opt = document.createElement("option");
    opt.value = e;
    opt.textContent = e;
    eng.appendChild(opt);
  }
  const mode = $("mode");
  for (const [value, label] of Object.entries(PATCH_MODE_LABELS)) {
    const opt = document.createElement("option");
    opt.value = value;
    opt.textContent = label;
    mode.appendChild(opt);
  }
  const scale = $("scale");
  SCALES.forEach((s, i) => {
    const opt = document.createElement("option");
    opt.value = String(i);
    opt.textContent = s[0];
    scale.appendChild(opt);
  });
}

function numOrNull(id) {
  const v = $(id).value.trim();
  if (v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function applyAllTracksPreset(engineName) {
  if (engineName) $("engine").value = engineName;
  $("engineMatch").value = "all";
  $("tracksMin").value = "4";
  $("tracksMax").value = "4";
  // 4× Acid is rare early — give the scan room
  if (Number($("limit").value) < 200000) $("limit").value = "500000";
}

async function startSearch(ev, { continueFrom = null } = {}) {
  if (ev?.preventDefault) ev.preventDefault();
  let tracksMin = numOrNull("tracksMin");
  let tracksMax = numOrNull("tracksMax");
  const engineMatch = $("engineMatch").value;
  const engine = $("engine").value || null;

  if (engineMatch === "all" && tracksMin != null && tracksMax == null) {
    tracksMax = tracksMin;
    $("tracksMax").value = String(tracksMax);
  }

  if (engine && engineMatch === "any" && tracksMin >= 4 && !continueFrom) {
    const ok = confirm(
      "Engine match is “≥1 track has it”, so results can mix other engines.\n\n" +
        "OK = search anyway\nCancel = switch to “all tracks are this engine” for a true 4× " +
        engine
    );
    if (!ok) {
      applyAllTracksPreset(engine);
      return;
    }
  }

  const start =
    continueFrom != null
      ? continueFrom >>> 0
      : parseSeed($("startSeed").value || "0");
  if (continueFrom != null) $("startSeed").value = fmtSeed(start);

  const q = {
    engine,
    engine_match: engineMatch,
    play_style: $("playStyle").value || null,
    mode: $("mode").value === "" ? null : Number($("mode").value),
    scale_idx: $("scale").value === "" ? null : Number($("scale").value),
    tempo_min: numOrNull("tempoMin"),
    tempo_max: numOrNull("tempoMax"),
    tracks_min: tracksMin,
    tracks_max: tracksMax,
    start,
    limit: Number($("limit").value) || 200000,
    max_results: Number($("maxResults").value) || 24,
  };
  const query = {
    engine: q.engine,
    engine_match: q.engine_match,
    play_style: q.play_style,
    mode: q.mode,
    scale_idx: q.scale_idx,
    tempo_min: q.tempo_min,
    tempo_max: q.tempo_max,
    tracks_min: q.tracks_min,
    tracks_max: q.tracks_max,
    exclude_seeds: excludeSeedsForScan(),
  };

  persistFilters();
  $("btnSearch").disabled = true;
  $("btnContinue").disabled = true;
  $("searchProg").textContent = "starting…";
  _resultsSig = "";
  if (!continueFrom) $("results").innerHTML = "";
  const prior = continueFrom ? lastSearchResults.slice() : [];
  const targetHits = continueFrom ? prior.length + q.max_results : q.max_results;
  searchRunning = true;
  terminateSearchWorkers();

  const nWorkers = Math.max(
    1,
    Math.min(4, navigator.hardwareConcurrency || 2)
  );
  const slice = Math.ceil(q.limit / nWorkers) || q.limit;
  const t0 = performance.now();
  const perWorker = new Map();
  const foundBySeed = new Map(prior.map((h) => [h.seed, h]));
  let finished = 0;
  let cancelled = false;
  lastSearchRangeEnd = (q.start + q.limit) >>> 0;

  const publish = () => {
    let scanned = 0;
    for (const st of perWorker.values()) scanned += st.scanned || 0;
    const found = [...foundBySeed.values()].slice(0, targetHits);
    const elapsed = (performance.now() - t0) / 1000;
    const rate = elapsed > 0 ? Math.round(scanned / elapsed) : 0;
    $("searchProg").textContent =
      `scanning… ${scanned}  hits ${found.length}` +
      (rate ? `  (~${rate}/s · ${nWorkers} workers)` : "");
    renderResults(found);
    if (found.length >= targetHits) {
      cancelled = true;
      for (const w of searchWorkers) w.postMessage({ type: "cancel" });
    }
  };

  const onDone = () => {
    finished += 1;
    if (finished < searchWorkers.length) return;
    searchRunning = false;
    $("btnSearch").disabled = false;
    $("btnContinue").disabled = false;
    let scanned = 0;
    for (const st of perWorker.values()) scanned += st.scanned || 0;
    const found = [...foundBySeed.values()].slice(0, targetHits);
    $("searchProg").textContent =
      `done — scanned ${scanned}, hits ${found.length}` +
      (lastSearchRangeEnd != null ? ` · next ${fmtSeed(lastSearchRangeEnd)}` : "");
    renderResults(found);
    terminateSearchWorkers();
  };

  for (let i = 0; i < nWorkers; i++) {
    const wStart = (q.start + i * slice) >>> 0;
    const limit = Math.min(slice, q.limit - i * slice);
    if (limit <= 0) continue;
    const worker = new Worker(new URL("./search_worker.js", import.meta.url), {
      type: "module",
    });
    const id = i;
    perWorker.set(id, { scanned: 0 });
    worker.onmessage = (ev) => {
      const st = ev.data || {};
      if (st.type === "progress" || st.type === "done") {
        perWorker.set(id, { scanned: st.scanned || 0 });
        for (const hit of st.found || []) {
          const key = normalizeSeedKey(hit.seed);
          if (!foundBySeed.has(key)) foundBySeed.set(key, { ...hit, seed: key });
        }
        publish();
      }
      if (st.type === "done") onDone();
    };
    worker.onerror = (e) => {
      $("searchProg").textContent = `error: ${e.message || "worker failed"}`;
      searchRunning = false;
      $("btnSearch").disabled = false;
      $("btnContinue").disabled = lastSearchRangeEnd == null;
      terminateSearchWorkers();
    };
    searchWorkers.push(worker);
    worker.postMessage({
      type: "search",
      start: wStart,
      limit,
      max_results: q.max_results,
      query,
    });
  }
  // each worker still stops at max_results locally; main merges up to targetHits
  if (!searchWorkers.length) {
    searchRunning = false;
    $("btnSearch").disabled = false;
    $("searchProg").textContent = "nothing to scan";
  }
}

function cancelSearch() {
  if (!searchRunning) return;
  for (const w of searchWorkers) w.postMessage({ type: "cancel" });
}

function continueSearch() {
  if (searchRunning) return;
  if (lastSearchRangeEnd == null) {
    toast("Run a search first");
    return;
  }
  startSearch(null, { continueFrom: lastSearchRangeEnd });
}

async function init() {
  bindRouting();
  loadMeta();
  restoreFilters();
  bindLibraryToolbar();
  bindKeyboard();
  bindLogToggle();
  await refreshFavorites();
  fillLiveCcControls();
  $("btnMidi").onclick = () =>
    connectMidi().catch((e) => {
      log(String(e.message || e));
      toast(String(e.message || e));
    });
  $("searchForm").onsubmit = (ev) => startSearch(ev);
  $("btnCancel").onclick = cancelSearch;
  $("btnContinue").onclick = continueSearch;
  $("hideRated")?.addEventListener("change", () => {
    persistFilters();
    if (lastSearchResults.length) renderResults(lastSearchResults, { force: true });
  });
  $("btnRandomStart")?.addEventListener("click", () => {
    const n = (Math.random() * 0x100000000) >>> 0;
    $("startSeed").value = fmtSeed(n);
    persistFilters();
  });
  $("btnSend").onclick = async () => {
    try {
      const seed = parseSeed($("seedInput").value);
      await loadAndPlay(seed);
      toast(`Sent ${fmtSeed(seed)}`);
    } catch (e) {
      log(String(e.message || e));
      toast(String(e.message || e));
    }
  };
  $("btnRead").onclick = () => {
    try {
      sendUnlock();
      log("read (status dump — brief mute)");
    } catch (e) {
      log(String(e.message || e));
      toast(String(e.message || e));
    }
  };
  $("btnWatch").onclick = () => {
    watching = !watching;
    $("btnWatch").textContent = watching ? "Stop" : "Watch";
    $("watchStatus").textContent = watching ? "watching…" : "watch idle";
    $("watchStatus").className = watching ? "status warn" : "status muted";
    if (watching && !midiIn) {
      log("connect MIDI first to watch");
      toast("Connect MIDI first");
    }
  };
  $("btnLikeNow").onclick = () =>
    rateLive("like").catch((e) => log(String(e.message || e)));
  $("btnDislikeNow").onclick = () =>
    rateLive("dislike").catch((e) => log(String(e.message || e)));
  $("seedInput").oninput = () => {
    syncSeedPhrasePreview();
    try {
      parseSeed($("seedInput").value);
      if (!lastLive?.seed) setRateEnabled(true);
    } catch (_) {
      if (!lastLive?.seed) setRateEnabled(false);
    }
    syncLiveRateButtons();
  };
  syncSeedPhrasePreview();

  let ccTimer = null;
  const sendCCDebounced = (ch, cc, value, label) => {
    clearTimeout(ccTimer);
    ccTimer = setTimeout(async () => {
      try {
        await sendCC(ch, cc, value);
        log(label);
      } catch (e) {
        log(String(e.message || e));
      }
    }, 40);
  };

  $("ccVol").oninput = () => {
    const v = Number($("ccVol").value);
    $("ccVolVal").textContent = String(v);
    sendCCDebounced(volReverbChannels(), 7, v, `CC7 volume=${v} → ch1–5`);
  };
  $("btnVolMute").onclick = async () => {
    $("ccVol").value = "0";
    $("ccVolVal").textContent = "0";
    try {
      await sendCC(volReverbChannels(), 7, 0);
      log("CC7 volume=0 → ch1–5");
    } catch (e) {
      log(String(e.message || e));
    }
  };
  $("btnVolFull").onclick = async () => {
    $("ccVol").value = "127";
    $("ccVolVal").textContent = "127";
    try {
      await sendCC(volReverbChannels(), 7, 127);
      log("CC7 volume=127 → ch1–5");
    } catch (e) {
      log(String(e.message || e));
    }
  };
  $("ccRev").oninput = () => {
    const v = Number($("ccRev").value);
    $("ccRevVal").textContent = String(v);
    $("reverbHint")?.classList.add("is-pulse");
    // ch1 sets global reverb + apply flags; also poke per-track slots
    sendCCDebounced(
      volReverbChannels(),
      91,
      v,
      `CC91 reverb=${v} → mix out (USB stems stay dry)`
    );
  };
  $("ccRev").addEventListener("change", () => {
    toast("Reverb sent — audible on mix out, not USB");
    $("reverbHint")?.classList.remove("is-pulse");
  });
  $("ccScale").onchange = async () => {
    try {
      const idx = Number($("ccScale").value);
      const cc = SCALE_CC9[idx] ?? 0;
      await sendCC(1, 9, cc);
      if (lastLive) lastLive.scale_idx = idx;
      renderLive();
      log(`CC9 scale → ${SCALE_NAMES[idx]} (seed unchanged — Read seed to confirm)`);
    } catch (e) {
      log(String(e.message || e));
    }
  };
  $("ccTonic").onchange = async () => {
    try {
      const pc = Number($("ccTonic").value);
      const note = 60 + pc;
      await sendNotePulse(1, note, 100, 100);
      if (lastLive) lastLive.tonic = pc;
      renderLive();
      log(`tonic note ${TONIC_NAMES[pc]} — lock applies on next regen, not in seed`);
    } catch (e) {
      log(String(e.message || e));
    }
  };

  // auto-try MIDI
  connectMidi().catch(() => {});
}

init();
