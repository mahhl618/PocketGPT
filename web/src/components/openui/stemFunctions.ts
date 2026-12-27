import { defineFunction } from '@openuidev/react-lang';
import { z } from 'zod/v4';

const finite = (n: number): number => {
  if (!Number.isFinite(n)) throw new Error('non-finite math result');
  return Math.abs(n) < 1e-12 ? 0 : n;
};

/**
 * Extended STEM, Engineering, Probability & Computer Science @functions
 * added on top of @openuidev/intelligent-ui-library's 59 built-ins.
 */
export const stemFunctions = [
  defineFunction({
    name: 'Sin',
    description: 'Sine of x in radians',
    params: z.object({ x: z.number() }),
    returns: z.number(),
    fn: ({ x }) => finite(Math.sin(x)),
  }),
  defineFunction({
    name: 'Cos',
    description: 'Cosine of x in radians',
    params: z.object({ x: z.number() }),
    returns: z.number(),
    fn: ({ x }) => finite(Math.cos(x)),
  }),
  defineFunction({
    name: 'Tan',
    description: 'Tangent of x in radians',
    params: z.object({ x: z.number() }),
    returns: z.number(),
    fn: ({ x }) => finite(Math.tan(x)),
  }),
  defineFunction({
    name: 'Asin',
    description: 'Arcsine in radians (returns null outside [-1, 1])',
    params: z.object({ x: z.number() }),
    returns: z.number().nullable(),
    fn: ({ x }) => (x < -1 || x > 1 ? null : finite(Math.asin(x))),
  }),
  defineFunction({
    name: 'Acos',
    description: 'Arccosine in radians (returns null outside [-1, 1])',
    params: z.object({ x: z.number() }),
    returns: z.number().nullable(),
    fn: ({ x }) => (x < -1 || x > 1 ? null : finite(Math.acos(x))),
  }),
  defineFunction({
    name: 'Atan',
    description: 'Arctangent in radians',
    params: z.object({ x: z.number() }),
    returns: z.number(),
    fn: ({ x }) => finite(Math.atan(x)),
  }),
  defineFunction({
    name: 'Atan2',
    description: 'Two-argument arctangent atan2(y, x) in radians',
    params: z.object({ y: z.number(), x: z.number() }),
    returns: z.number(),
    fn: ({ y, x }) => finite(Math.atan2(y, x)),
  }),
  defineFunction({
    name: 'Exp',
    description: 'Exponential e^x',
    params: z.object({ x: z.number() }),
    returns: z.number(),
    fn: ({ x }) => finite(Math.exp(x)),
  }),
  defineFunction({
    name: 'Ln',
    description: 'Natural logarithm ln(x); null when x <= 0',
    params: z.object({ x: z.number() }),
    returns: z.number().nullable(),
    fn: ({ x }) => (x <= 0 ? null : finite(Math.log(x))),
  }),
  defineFunction({
    name: 'Log10',
    description: 'Base-10 logarithm log10(x) (useful for dB / Bode plots); null when x <= 0',
    params: z.object({ x: z.number() }),
    returns: z.number().nullable(),
    fn: ({ x }) => (x <= 0 ? null : finite(Math.log10(x))),
  }),
  defineFunction({
    name: 'Log2',
    description: 'Base-2 logarithm log2(x) (CS complexity & information entropy); null when x <= 0',
    params: z.object({ x: z.number() }),
    returns: z.number().nullable(),
    fn: ({ x }) => (x <= 0 ? null : finite(Math.log2(x))),
  }),
  defineFunction({
    name: 'DegToRad',
    description: 'Convert degrees to radians',
    params: z.object({ deg: z.number() }),
    returns: z.number(),
    fn: ({ deg }) => finite((deg * Math.PI) / 180),
  }),
  defineFunction({
    name: 'RadToDeg',
    description: 'Convert radians to degrees',
    params: z.object({ rad: z.number() }),
    returns: z.number(),
    fn: ({ rad }) => finite((rad * 180) / Math.PI),
  }),
  defineFunction({
    name: 'Pi',
    description: 'Mathematical constant pi (3.14159265...)',
    params: z.object({}),
    returns: z.number(),
    fn: () => Math.PI,
  }),
  defineFunction({
    name: 'Linspace',
    description: 'Generates count evenly spaced numbers from start to end inclusive (max 300)',
    params: z.object({
      start: z.number(),
      end: z.number(),
      count: z.number().optional(),
    }),
    returns: z.array(z.number()),
    fn: ({ start, end, count = 41 }) => {
      const n = Math.max(2, Math.min(300, Math.round(count)));
      const step = (end - start) / (n - 1);
      return Array.from({ length: n }, (_, i) =>
        Number((i === n - 1 ? end : start + i * step).toPrecision(10))
      );
    },
  }),
  defineFunction({
    name: 'ToFixed',
    description: 'Format a number with fixed decimal digits as string',
    params: z.object({ value: z.number(), digits: z.number().optional() }),
    returns: z.string(),
    fn: ({ value, digits = 2 }) => {
      if (!Number.isFinite(value)) return '—';
      const d = Math.max(0, Math.min(8, Math.round(digits)));
      return value.toFixed(d);
    },
  }),
  defineFunction({
    name: 'BitStr',
    description: 'Integer formatted as binary string padded to bits (CS/digital logic), e.g. @BitStr(13, 8) -> "00001101"',
    params: z.object({ n: z.number(), bits: z.number().optional() }),
    returns: z.string(),
    fn: ({ n, bits = 8 }) => {
      const w = Math.max(1, Math.min(32, Math.round(bits)));
      const int = Math.trunc(n);
      const unsigned = int < 0 ? (int >>> 0) & ((1 << w) - 1 || 0xffffffff) : int >>> 0;
      return unsigned.toString(2).padStart(w, '0').slice(-w);
    },
  }),
  defineFunction({
    name: 'HexStr',
    description: 'Integer formatted as hexadecimal string, e.g. @HexStr(255) -> "0xFF"',
    params: z.object({ n: z.number(), width: z.number().optional() }),
    returns: z.string(),
    fn: ({ n, width = 2 }) => {
      const w = Math.max(1, Math.min(8, Math.round(width)));
      const hex = (Math.trunc(n) >>> 0).toString(16).toUpperCase().padStart(w, '0');
      return `0x${hex}`;
    },
  }),
  defineFunction({
    name: 'Factorial',
    description: 'Factorial n! for integer 0 <= n <= 170',
    params: z.object({ n: z.number() }),
    returns: z.number().nullable(),
    fn: ({ n }) => {
      const k = Math.trunc(n);
      if (k < 0 || k > 170) return null;
      let acc = 1;
      for (let i = 2; i <= k; i++) acc *= i;
      return finite(acc);
    },
  }),
  defineFunction({
    name: 'Comb',
    description: 'Binomial coefficient C(n, k) for probability & combinatorics',
    params: z.object({ n: z.number(), k: z.number() }),
    returns: z.number(),
    fn: ({ n, k }) => {
      const nn = Math.trunc(n);
      const kk = Math.trunc(k);
      if (kk < 0 || kk > nn || nn < 0 || nn > 170) return 0;
      const r = Math.min(kk, nn - kk);
      let num = 1;
      for (let i = 1; i <= r; i++) num = (num * (nn - r + i)) / i;
      return finite(Math.round(num));
    },
  }),
  defineFunction({
    name: 'NormalPdf',
    description: 'Normal distribution PDF value at x with mean mu (default 0) and std sigma (default 1)',
    params: z.object({
      x: z.number(),
      mu: z.number().optional(),
      sigma: z.number().optional(),
    }),
    returns: z.number(),
    fn: ({ x, mu = 0, sigma = 1 }) => {
      const s = Math.max(1e-6, Math.abs(sigma));
      const zVal = (x - mu) / s;
      return finite(Math.exp(-0.5 * zVal * zVal) / (s * Math.sqrt(2 * Math.PI)));
    },
  }),
];
