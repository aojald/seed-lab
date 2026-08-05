export const SCALES = [
  ["major", [0, 2, 4, 5, 7, 9, 11]],
  ["minor", [0, 2, 3, 5, 7, 8, 10]],
  ["harmonic minor", [0, 2, 3, 5, 7, 8, 11]],
  ["blues", [0, 3, 5, 6, 7, 10]],
  ["major pentatonic", [0, 2, 4, 7, 9]],
  ["minor pentatonic", [0, 3, 5, 7, 10]],
  ["dorian", [0, 2, 3, 5, 7, 9, 10]],
  ["phrygian", [0, 1, 3, 5, 7, 8, 10]],
  ["lydian", [0, 2, 4, 6, 7, 9, 11]],
  ["mixolydian", [0, 2, 4, 5, 7, 9, 10]],
  ["locrian", [0, 1, 3, 5, 6, 8, 10]],
  ["whole tone", [0, 2, 4, 6, 8, 10]],
  ["double harmonic", [0, 1, 4, 5, 7, 8, 11]],
  ["hungarian minor", [0, 2, 3, 6, 7, 8, 11]],
  ["phrygian dominant", [0, 1, 4, 5, 7, 8, 10]],
  ["hirajoshi", [0, 2, 3, 7, 8]],
  ["insen", [0, 1, 5, 7, 10]],
  ["prometheus", [0, 2, 4, 6, 9, 10]],
  ["octatonic (WT/HT)", [0, 2, 3, 5, 6, 8, 9, 11]],
  ["persian", [0, 1, 4, 5, 6, 8, 11]],
];

export function scaleName(idx) {
  return SCALES[idx % 20][0];
}

export function scaleDegrees(idx) {
  return SCALES[idx % 20][1];
}

export const VOICING_OCTAVES = [
  [0, 0, 0, 0],
  [1, 0, 0, 0],
  [1, 1, 0, 0],
  [-1, 0, 0, 0],
  [-1, 1, 0, 0],
  [0, 1, 0, 0],
  [-1, 1, 0, 0],
  [0, 0, 0, -1],
];

export const PATCH_MODE_LABELS = {
  0: "0 — loop (poly / mixed)",
  1: "1 — loop (no Acid)",
  2: "2 — one-off / stop (perc)",
};
