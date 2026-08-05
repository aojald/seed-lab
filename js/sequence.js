/** Track sequence generators (keeps RNG stream aligned across tracks). */
import { MELODIC_N, PERC_N, euclidFill } from "./euclid.js";
import { VOICING_OCTAVES, scaleDegrees } from "./scales.js";

const THRESH_MELODIC = 1.4173393e9;

function near(degs, target) {
  if (!degs.length) return target;
  let best = degs[0];
  let bestD = Math.abs(best - target);
  for (let i = 1; i < degs.length; i++) {
    const d = Math.abs(degs[i] - target);
    if (d < bestD) {
      best = degs[i];
      bestD = d;
    }
  }
  return best;
}

function expandNotes(notes, cap = 8) {
  const out = notes.slice();
  for (const n of notes) {
    if (out.length >= cap) break;
    out.push(Math.min(n + 12, 127));
  }
  return out.slice(0, cap);
}

function buildChordRels(branch, takeDeg2, voicing, degs) {
  const [o0, o1, o2, o3] = voicing;
  const rel = new Set([o0 * 12]);
  if (branch === 0) {
    rel.add(near(degs, 7) + o2 * 12);
  } else {
    if (takeDeg2) rel.add(near(degs, 2) + (o2 + 1) * 12);
    else rel.add(near(degs, 7) + o2 * 12);
    rel.add(near(degs, 4) + o1 * 12);
    if (branch === 2) rel.add(near(degs, 10) + o3 * 12);
  }
  return rel;
}

function genMelodic294f4(rng, role, tonic, degs) {
  const N = MELODIC_N[rng.next() % 12];
  rng.next();
  const branch = rng.next() % 3;
  const v = rng.next() & 7;
  const voicing = VOICING_OCTAVES[v];
  let take2 = false;
  if (branch !== 0) take2 = (rng.next() & 1) !== 0;
  const base = role === 0 ? tonic + 36 : tonic + ((rng.next() & 1) === 0 ? 60 : 48);

  const rel = buildChordRels(branch, take2, voicing, degs);
  let notes = [...rel].map((r) => Math.max(0, Math.min(127, base + r))).sort((a, b) => a - b);
  notes = [...new Set(notes)];
  notes = expandNotes(notes);
  let nnotes = Math.max(1, notes.length);

  const pickMode = rng.next() & 3;
  if (pickMode === 1 && notes.length > 1) {
    notes = notes.slice().reverse();
  } else if (pickMode === 2 && nnotes !== 2 && notes.length < 8) {
    const mirrored = notes.slice().reverse();
    for (const n of mirrored) {
      if (notes.length >= 8) break;
      if (!notes.includes(n)) notes.push(n);
    }
    nnotes = notes.length;
  }

  const lo = (N * 5) >> 3;
  const span = ((N * 7) >> 3) + 1 - lo;
  const K = lo + (rng.next() % span);
  const R = rng.next() % N;
  const hits = euclidFill(K, N, R);

  const a = rng.next();
  const velEven = rng.next() * 1.0477379e-10 + 0.3;

  const events = [];
  let hitI = 0;
  for (let step = 0; step < hits.length; step++) {
    if (!hits[step]) continue;
    const idx = pickMode === 3 ? rng.next() % nnotes : hitI % nnotes;
    hitI += 1;
    const u = rng.next();
    let vel;
    if (step & 1) vel = a * 9.3132266e-11 + 0.45 + u * 6.9849196e-11 - 0.15;
    else vel = velEven;
    events.push({ step, note: notes[idx] ?? tonic + 60, velocity: vel });
  }

  return {
    generator: "melodic_294f4",
    role,
    N,
    K,
    R,
    hits,
    notes,
    events,
    meta: { branch, pick_mode: pickMode, voicing: v },
  };
}

function sync2754c(rng, voicing, p7, degs) {
  let take2 = false;
  if (p7 >= 3) take2 = (rng.next() & 1) !== 0;
  const [o0, o1, o2, o3] = VOICING_OCTAVES[voicing];
  const rel = new Set([o0 * 12]);
  if (p7 < 3) {
    rel.add(near(degs, 7) + o2 * 12);
  } else {
    if (take2) rel.add(near(degs, 2) + (o2 + 1) * 12);
    else rel.add(near(degs, 7) + o2 * 12);
    rel.add(near(degs, 4) + o1 * 12);
    if (p7 !== 3) rel.add(near(degs, 10) + o3 * 12);
  }
  rng.next();
  rng.next();
  rng.next();
  for (const _ of rel) rng.next();
  return rel.size;
}

function genPerc28c20(rng, role, tonic, degs) {
  const scaleN = Math.max(1, degs.length);
  const N = PERC_N[rng.next() % 9];

  const r = rng.next();
  let rate;
  if (role === 1) {
    const t = r & 3;
    rate = t === 0 ? 0.5 : t === 3 ? 2.0 : 1.0;
  } else if (role === 3) {
    rate = r % 3 === 0 ? 0.25 : 0.5;
  } else if (role === 0) {
    rate = r & 1 ? 0.5 : 1.0;
  } else {
    rate = r % 3 === 0 ? 2.0 : 1.0;
  }

  let K;
  if (role === 3) K = Math.min(N, 2 + (rng.next() & 3));
  else {
    const kmax = N * 3 < 8 ? 1 : (N * 3) >> 2;
    K = Math.min(N, 1 + (rng.next() % kmax));
  }
  const R = rng.next() % N;
  const hits = euclidFill(K, N, R);

  const curveU = rng.next();
  let a4 = 0;
  let voicing = 0;
  let p7 = 0;
  if (role === 1) {
    a4 = rng.next() % 3;
    rng.next(); // b8 unused for events note
    rng.next();
  } else if (role === 3) {
    voicing = rng.next() & 7;
    p7 = (rng.next() % 3) + 2;
  } else if (role === 0) {
    rng.next();
  }

  const events = [];
  let note = tonic + 36;
  if (N !== 0) {
    for (let step = 0; step < hits.length; step++) {
      if (!hits[step]) continue;
      let vel = 0.5;
      if (role === 1) {
        rng.next();
        if (a4 === 2) rng.next();
        vel = rng.next() * 1.0477379e-10 + 0.3;
      } else if (role === 3) {
        sync2754c(rng, voicing, p7, degs);
        vel = 0.5;
      } else if (role === 0) {
        rng.next();
        rng.next();
        rng.next();
        vel = rng.next() * 1.0477379e-10 + 0.3;
      } else {
        rng.next();
        const deg = rng.next() % 12;
        note = tonic + deg + 36;
        vel = rng.next() * 1.0477379e-10 + 0.3;
      }
      events.push({ step, note, velocity: vel });
    }
  }

  return {
    generator: "perc_28c20",
    role,
    N,
    K,
    R,
    hits,
    notes: [note],
    events,
    meta: { rate, curve: curveU % 5 },
  };
}

function gen26e80(rng, role, tonic, _degs) {
  const N = MELODIC_N[rng.next() % 12];
  const span = ((3 * N) >> 2) - (N >> 3) + 1;
  const K = (N >> 3) + (rng.next() % span);
  const R = 0;
  const hits = euclidFill(K, N, R);
  const rate = rng.next() & 1 ? 0.5 : 1.0;
  if (role === 0) rng.next();
  const events = [];
  for (let step = 0; step < hits.length; step++) {
    if (!hits[step]) continue;
    rng.next();
    if (role === 1 || role === 2) rng.next();
    rng.next();
    rng.next();
    events.push({ step, note: tonic + 60, velocity: 0.5 });
  }
  return {
    generator: "alt_26e80",
    role,
    N,
    K,
    R,
    hits,
    notes: [],
    events,
    meta: { rate },
  };
}

function gen265c0(rng, role, tonic, _degs) {
  const d = (rng.next() & 7) + 1;
  const hits = new Array(16).fill(0);
  let steps = [0];
  let m = 0;
  if (d === 1) {
    steps = [0];
  } else if (role !== 0) {
    m = (rng.next() & 3) + 1;
    steps = [];
    let s = 0;
    while (true) {
      steps.push(s);
      if (m === 0) break;
      s += (8 / m) | 0;
      if (s > 15) break;
    }
  } else {
    steps = [0];
  }
  for (const s of steps) {
    if (s >= 0 && s < 16) hits[s] = 1;
    if (role === 1 || role === 2) {
      rng.next();
      rng.next();
    }
  }
  const events = steps
    .filter((s) => s >= 0 && s < 16)
    .map((s) => ({ step: s, note: tonic + 60, velocity: 0.8 }));
  return {
    generator: "fixed_265c0",
    role,
    N: 16,
    K: null,
    R: null,
    hits,
    notes: [],
    events,
    meta: { rate: 1.0 / d, m },
  };
}

function gen28878(rng, role, tonic, degs) {
  const N = MELODIC_N[rng.next() % 12];
  const span = ((3 * N) >> 2) - (N >> 3) + 1;
  const K = (N >> 3) + (rng.next() % span);
  const R = rng.next() % N;
  const hits = euclidFill(K, N, R);
  const rate = 1.0 / ((rng.next() & 7) + 1);
  const rem = rng.next() % 3;
  let voicing = rng.next() & 7;
  let p7 = rem + 2;
  const events = [];
  for (let step = 0; step < hits.length; step++) {
    if (!hits[step]) continue;
    sync2754c(rng, voicing, p7, degs);
    if (rng.next() < THRESH_MELODIC) {
      p7 = (rng.next() % 3) + 2;
      voicing = rng.next() & 7;
    }
    events.push({ step, note: tonic + 48, velocity: 0.5 });
  }
  return {
    generator: "role3_28878",
    role,
    N,
    K,
    R,
    hits,
    notes: [],
    events,
    meta: { rate },
  };
}

export function generateOneTrackSequence(rng, { patchMode, role, tonic, scaleIdx }) {
  const degs = scaleDegrees(scaleIdx);
  let seq;
  if (patchMode === 2) seq = genPerc28c20(rng, role, tonic, degs);
  else if (role === 2) seq = gen265c0(rng, role, tonic, degs);
  else if (role === 3) seq = gen28878(rng, role, tonic, degs);
  else if (patchMode === 1) seq = gen265c0(rng, role, tonic, degs);
  else {
    const u = rng.next();
    seq =
      u < THRESH_MELODIC
        ? genMelodic294f4(rng, role, tonic, degs)
        : gen26e80(rng, role, tonic, degs);
  }

  if (
    patchMode === 0 &&
    (seq.generator === "fixed_265c0" ||
      seq.generator === "alt_26e80" ||
      seq.generator === "role3_28878")
  ) {
    if ((rng.next() & 1) !== 0 && seq.events.length) {
      for (let i = 0; i < seq.events.length; i++) {
        if ((i & 3) === 0) seq.events[i].velocity = 1.0;
        else seq.events[i].velocity = rng.next() * 1.0477379e-10 + 0.55;
      }
    }
  }
  return seq;
}
