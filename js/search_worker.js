import { scanChunk } from "./fast_scan.js";

let cancel = false;

self.onmessage = (ev) => {
  const msg = ev.data || {};
  if (msg.type === "cancel") {
    cancel = true;
    return;
  }
  if (msg.type !== "search") return;

  cancel = false;
  const {
    start = 0,
    limit = 200000,
    max_results = 24,
    query = {},
    chunk = 4000,
  } = msg;

  const q = { ...query };
  // Normalize empties
  for (const k of Object.keys(q)) {
    if (q[k] === "" || q[k] === undefined) q[k] = null;
  }

  let cursor = start >>> 0;
  let remaining = Math.max(0, limit | 0);
  let scanned = 0;
  const found = [];
  const t0 = performance.now();

  while (remaining > 0 && found.length < max_results && !cancel) {
    const n = Math.min(chunk, remaining, max_results - found.length > 0 ? remaining : remaining);
    const { found: hits, scanned: nScan } = scanChunk(cursor, n, q, max_results - found.length);
    scanned += nScan;
    remaining -= nScan;
    cursor = (cursor + nScan) >>> 0;
    for (const h of hits) found.push(h);

    const elapsed = (performance.now() - t0) / 1000;
    self.postMessage({
      type: "progress",
      scanned,
      found: found.slice(),
      running: true,
      rate: elapsed > 0 ? Math.round(scanned / elapsed) : 0,
    });
  }

  self.postMessage({
    type: "done",
    scanned,
    found,
    cancelled: cancel,
    error: null,
  });
};
