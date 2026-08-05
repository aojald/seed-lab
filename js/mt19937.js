/** MT19937 PRNG used for deterministic seed → patch expansion. */
const N = 624;
const M = 397;
const MATRIX_A = 0x9908b0df;
const UPPER_MASK = 0x80000000;
const LOWER_MASK = 0x7fffffff;

export class MT19937 {
  constructor(seed = 5489) {
    this.mt = new Uint32Array(N);
    this.mti = N + 1;
    this.seed(seed);
  }

  seed(seed) {
    seed >>>= 0;
    this.mt[0] = seed;
    for (let i = 1; i < N; i++) {
      const prev = this.mt[i - 1];
      this.mt[i] =
        (Math.imul(0x6c078965, (prev ^ (prev >>> 30)) >>> 0) + i) >>> 0;
    }
    this.mti = N; // first pull twists
  }

  genrand_int32() {
    if (this.mti >= N) this._twist();
    let y = this.mt[this.mti++];
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return y >>> 0;
  }

  next() {
    return this.genrand_int32();
  }

  _twist() {
    const mt = this.mt;
    for (let i = 0; i < N; i++) {
      const x = (mt[i] & UPPER_MASK) | (mt[(i + 1) % N] & LOWER_MASK);
      let xA = x >>> 1;
      if (x & 1) xA ^= MATRIX_A;
      mt[i] = (mt[(i + M) % N] ^ xA) >>> 0;
    }
    this.mti = 0;
  }
}
