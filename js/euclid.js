export function euclidFill(pulses, steps, rotation = 0) {
  steps = Math.min(steps | 0, 32);
  if (steps <= 0) return [];
  pulses = Math.min(pulses | 0, steps);
  rotation = Math.min(rotation | 0, steps);
  const hits = [];
  for (let i = 0; i < steps; i++) {
    hits.push(
      Math.floor(((i + 1) * pulses) / steps) !== Math.floor((i * pulses) / steps)
        ? 1
        : 0
    );
  }
  if (rotation) return hits.slice(rotation).concat(hits.slice(0, rotation));
  return hits;
}

export const MELODIC_N = [8, 8, 16, 16, 32, 32, 12, 24, 10, 20, 14, 28];
export const PERC_N = [4, 6, 8, 8, 12, 16, 16, 24, 32];
