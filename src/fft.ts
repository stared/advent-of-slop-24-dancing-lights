/** In-place radix-2 FFT of a fixed size, with its tables worked out once. */
export class FFT {
  readonly re: Float32Array;
  readonly im: Float32Array;
  private readonly cos: Float32Array;
  private readonly sin: Float32Array;
  private readonly rev: Uint32Array;

  constructor(readonly size: number) {
    this.re = new Float32Array(size);
    this.im = new Float32Array(size);
    this.cos = Float32Array.from({ length: size / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / size));
    this.sin = Float32Array.from({ length: size / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / size));
    const bits = Math.log2(size);
    this.rev = Uint32Array.from({ length: size }, (_, i) => {
      let r = 0;
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      return r;
    });
  }

  run(): void {
    const { re, im, cos, sin, rev, size } = this;
    for (let i = 0; i < size; i++) {
      const j = rev[i]!;
      if (j > i) {
        const a = re[i]!, b = im[i]!;
        re[i] = re[j]!; im[i] = im[j]!;
        re[j] = a; im[j] = b;
      }
    }
    for (let half = 1; half < size; half *= 2) {
      const stride = size / (half * 2);
      for (let start = 0; start < size; start += half * 2) {
        for (let k = 0; k < half; k++) {
          const c = cos[k * stride]!, s = -sin[k * stride]!;
          const p = start + k, q = p + half;
          const tr = re[q]! * c - im[q]! * s, ti = re[q]! * s + im[q]! * c;
          re[q] = re[p]! - tr; im[q] = im[p]! - ti;
          re[p] = re[p]! + tr; im[p] = im[p]! + ti;
        }
      }
    }
  }
}

export const hann = (n: number): Float32Array =>
  Float32Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
