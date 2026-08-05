/** Fast seed scanner with early rejects for search filters. */
import { MT19937 } from "./mt19937.js";
import { MODES, ROLES, pickEngine } from "./engines.js";
import { PATCH_MODE_BAG, ROLE_BAG_MULTI, ROLE_BAG_ONE } from "./patch.js";
import { scaleName } from "./scales.js";
import { seedToPhrase } from "./seed_phrase.js";
import { generateOneTrackSequence } from "./sequence.js";

function u32AsF(u) {
  return u >>> 0;
}

export function matchSeed(seed, q) {
  seed >>>= 0;
  if (q._excludeSet?.has(seed)) return null;
  if (q.exclude_seeds?.length && q.exclude_seeds.includes(seed)) return null;
  const rng = new MT19937(seed);

  const patchMode = PATCH_MODE_BAG[rng.next() % 5];
  const modeQ = q.mode;
  if (modeQ != null && patchMode !== modeQ) return null;

  const play = q.play_style || q.play;
  if ((play === "oneoff" || play === "one_off" || play === "stop") && patchMode !== 2)
    return null;
  if ((play === "loop" || play === "loops") && patchMode === 2) return null;

  const tempoU = rng.next();
  const tempoBpm = u32AsF(tempoU) * 3.259629e-8 + 50.0;
  if (q.tempo_min != null && tempoBpm < q.tempo_min) return null;
  if (q.tempo_max != null && tempoBpm > q.tempo_max) return null;

  const n = (rng.next() & 3) + 1;
  if (q.tracks_min != null && n < q.tracks_min) return null;
  if (q.tracks_max != null && n > q.tracks_max) return null;

  const eng = q.engine || null;
  const how = q.engine_match || "any";

  const bag = (n === 1 ? ROLE_BAG_ONE : ROLE_BAG_MULTI).slice();
  const roles = [];
  const roleParams = [];
  for (let i = 0; i < n; i++) {
    const idx = rng.next() % bag.length;
    const role = bag.splice(idx, 1)[0];
    const tr = { role, param_38: 0, density: 0, param_40: 0 };
    if (role === 0) {
      tr.param_38 = (rng.next() & 1) ^ 1;
      tr.param_40 = 0.5;
      tr.density = u32AsF(rng.next()) * 4.6566133e-11 + 0.4;
    } else if (role === 1) {
      tr.param_38 = patchMode === 1 ? 2 : rng.next() % 3;
      tr.param_40 = 0.25;
      tr.density = u32AsF(rng.next()) * 1.1641532e-10 + 0.25;
    } else if (role === 2) {
      tr.param_38 = 0;
      const densU = rng.next();
      tr.param_40 = 0.25;
      tr.density = u32AsF(densU) * 1.1641532e-10 + 0.25;
    } else if (role === 3) {
      tr.param_38 = 2;
      tr.param_40 = 0.125;
      tr.density = u32AsF(rng.next()) * 1.1641532e-10 + 0.25;
    }
    roles.push(role);
    roleParams.push(tr);
  }

  if (eng) {
    const allowed = ROLES[eng];
    if (!allowed || !MODES[eng]?.has(patchMode)) return null;
    if (how === "all" || how === "only") {
      if (!roles.every((r) => allowed.has(r))) return null;
      if (q.tracks_min == null && n < 2) return null;
    } else if (!roles.some((r) => allowed.has(r))) {
      return null;
    }
  }

  const tonic = rng.next() % 12;
  const scaleIdx = rng.next() % 20;
  if (q.scale_idx != null && scaleIdx !== (q.scale_idx | 0)) return null;
  if (q.scale && scaleName(scaleIdx) !== q.scale) return null;

  for (const tr of roleParams) {
    generateOneTrackSequence(rng, {
      patchMode,
      role: tr.role,
      tonic,
      scaleIdx,
    });
  }

  const names = [];
  for (const tr of roleParams) {
    names.push(pickEngine(rng, patchMode, tr.role, true).name);
  }

  if (eng) {
    if (how === "all" || how === "only") {
      if (names.some((e) => e !== eng)) return null;
    } else {
      if (!names.includes(eng)) return null;
      const need = q.engine_min_count;
      if (need != null && names.filter((e) => e === eng).length < (need | 0)) return null;
    }
  }

  const engineCounts = {};
  for (const name of names) engineCounts[name] = (engineCounts[name] || 0) + 1;

  return {
    seed: "0x" + seed.toString(16).padStart(8, "0"),
    phrase: seedToPhrase(seed),
    patch_mode: patchMode,
    play_style: patchMode === 2 ? "oneoff" : "loop",
    tempo_bpm: Math.round(tempoBpm * 10000) / 10000,
    tonic,
    scale_idx: scaleIdx,
    scale_name: scaleName(scaleIdx),
    engines: names,
    track_count: n,
    engine_counts: engineCounts,
    tracks: names.map((e, i) => ({ index: i, engine: e })),
  };
}

export function scanChunk(start, count, q, maxResults) {
  const found = [];
  let scanned = 0;
  const qq = { ...q };
  if (qq.exclude_seeds?.length && !qq._excludeSet) {
    qq._excludeSet = new Set(qq.exclude_seeds.map((s) => s >>> 0));
  }
  for (let i = 0; i < count; i++) {
    scanned += 1;
    const hit = matchSeed((start + i) >>> 0, qq);
    if (hit) {
      found.push(hit);
      if (found.length >= maxResults) break;
    }
  }
  return { found, scanned };
}
