/** Full seed → patch (globals + sequences + engines). */
import { MT19937 } from "./mt19937.js";
import { pickEngine } from "./engines.js";
import { scaleName } from "./scales.js";
import { generateOneTrackSequence } from "./sequence.js";

export const PATCH_MODE_BAG = [0, 0, 1, 1, 2];
export const ROLE_BAG_ONE = [0, 0, 1, 1, 3];
export const ROLE_BAG_MULTI = [0, 0, 1, 1, 3, 2];

function u32AsF(u) {
  return u >>> 0;
}

export function generatePatch(seed, { tonicLock = null, scaleLock = null, burnEngineParams = true } = {}) {
  seed >>>= 0;
  const rng = new MT19937(seed);

  const patchMode = PATCH_MODE_BAG[rng.next() % 5];
  const tempoU = rng.next();
  const tempoBpm = u32AsF(tempoU) * 3.259629e-8 + 50.0;

  const n = (rng.next() & 3) + 1;
  const bag = (n === 1 ? ROLE_BAG_ONE : ROLE_BAG_MULTI).slice();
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
    roleParams.push(tr);
  }

  const tonic = tonicLock != null ? tonicLock % 12 : rng.next() % 12;
  const scaleIdx = scaleLock != null ? scaleLock % 20 : rng.next() % 20;

  const sequences = roleParams.map((tr) =>
    generateOneTrackSequence(rng, {
      patchMode,
      role: tr.role,
      tonic,
      scaleIdx,
    })
  );

  const tracks = roleParams.map((tr, i) => {
    const eng = pickEngine(rng, patchMode, tr.role, burnEngineParams);
    const seq = sequences[i];
    return {
      index: i,
      role: tr.role,
      role_params: tr,
      sequence: seq,
      engine: eng,
    };
  });

  return {
    seed,
    patch_mode: patchMode,
    tempo_bpm: tempoBpm,
    tonic,
    scale_idx: scaleIdx,
    scale_name: scaleName(scaleIdx),
    tracks,
  };
}

export function patchAsDict(p) {
  return {
    seed: "0x" + (p.seed >>> 0).toString(16).padStart(8, "0"),
    patch_mode: p.patch_mode,
    tempo_bpm: Math.round(p.tempo_bpm * 10000) / 10000,
    tonic: p.tonic,
    scale_idx: p.scale_idx,
    scale_name: p.scale_name,
    tracks: p.tracks.map((t) => ({
      index: t.index,
      role: t.role,
      engine: t.engine.name,
      candidates: t.engine.candidates,
      generator: t.sequence.generator,
      N: t.sequence.N,
      K: t.sequence.K,
      R: t.sequence.R,
      hits: t.sequence.hits.reduce((a, b) => a + b, 0),
      n_events: t.sequence.events.length,
      notes: t.sequence.notes.slice(0, 8),
    })),
  };
}
