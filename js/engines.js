/** Engine eligibility and selection for a patch mode / role. */

export const POOL_ORDER = [
  "Subtractive",
  "FM",
  "Acid (303)",
  "Noise",
  "Speech",
  "Plucked String",
  "SuperSaw",
  "Harmonic",
];

export const MODES = {
  Subtractive: new Set([0, 1, 2]),
  FM: new Set([0, 1, 2]),
  "Acid (303)": new Set([0, 2]),
  Noise: new Set([0, 1, 2]),
  Speech: new Set([0, 1, 2]),
  "Plucked String": new Set([0, 1, 2]),
  SuperSaw: new Set([0, 1, 2]),
  Harmonic: new Set([0, 1, 2]),
};

export const ROLES = {
  Subtractive: new Set([0, 1, 3]),
  FM: new Set([0, 1, 3]),
  "Acid (303)": new Set([0, 1]),
  Noise: new Set([1, 2]),
  Speech: new Set([0, 2, 3]),
  "Plucked String": new Set([0, 1, 2]),
  SuperSaw: new Set([0, 1, 3]),
  Harmonic: new Set([0, 1, 3]),
};

const PARAM_DIMS = {
  Harmonic: [25, 19, 2],
  SuperSaw: [22, 8, 2],
  "Plucked String": [13, 7, 2],
  Speech: [19, 6, 2],
  Noise: [13, 5, 2],
  "Acid (303)": [18, 5, 2],
  FM: [27, 9, 2],
  Subtractive: [21, 7, 2],
};

export function eligibleEngines(patchMode, role) {
  const out = [];
  for (const name of POOL_ORDER) {
    if (MODES[name].has(patchMode) && ROLES[name].has(role)) out.push(name);
  }
  return out;
}

export function pickEngine(rng, patchMode, role, burnParams = true) {
  const cands = eligibleEngines(patchMode, role);
  if (!cands.length) throw new Error(`no engines mode=${patchMode} role=${role}`);
  const idx = rng.next() % cands.length;
  const name = cands[idx];
  const paramsA = [];
  const paramsBc = [];
  let gain = 0;
  if (burnParams) {
    const [a, b, c] = PARAM_DIMS[name];
    for (let i = 0; i < a; i++) paramsA.push(rng.next() * 2.3283064e-10);
    for (let g = 0; g < b; g++) {
      const row = [];
      for (let j = 0; j < c; j++) {
        const u = rng.next();
        let f = u * 2.3283064e-10;
        if (patchMode !== 1 && role !== 2) {
          if (u < 2.1474836e9) f = (f - 0.5) + (f - 0.5);
          else f = 0.0;
        }
        row.push(f);
      }
      paramsBc.push(row);
    }
    gain = rng.next() * 2.3283064e-10;
  }
  return { name, candidates: cands, index: idx, paramsA, paramsBc, gain };
}
