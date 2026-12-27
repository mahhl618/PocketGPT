/**
 * Zero-eval safe recursive-descent mathematical expression evaluator (60fps client-side).
 * Supports:
 * - Unicode math operators (· × ⋅ − – ÷ ² ³) and leading `y =` / `f(x) =` stripping
 * - Greek symbols & bidirectional ASCII aliases (ω/omega/w, φ/phi, θ/theta, α/alpha, λ/lambda, π/pi...)
 * - Implicit multiplication (`2x`, `A sin(ωx + φ)`, `(x+1)(x-1)`, `2πfx`)
 * - Standard scientific functions (sin, cos, tan, asin, acos, atan, sinh, cosh, tanh, exp, ln, log, log10, log2, sqrt, cbrt, abs, sign, floor, ceil, round, pow, min, max, sinc)
 */

const GREEK_ALIAS_GROUPS: string[][] = [
  ['ω', 'omega', 'w'],
  ['φ', 'ϕ', 'phi'],
  ['θ', 'theta'],
  ['α', 'alpha'],
  ['β', 'beta'],
  ['γ', 'gamma'],
  ['δ', 'delta'],
  ['Δ', 'Delta'],
  ['ε', 'ϵ', 'eps', 'epsilon'],
  ['ζ', 'zeta'],
  ['η', 'eta'],
  ['λ', 'lambda'],
  ['μ', 'mu'],
  ['ν', 'nu'],
  ['ξ', 'xi'],
  ['ρ', 'rho'],
  ['σ', 'sigma'],
  ['τ', 'tau'],
  ['ψ', 'psi'],
  ['Ω', 'Omega'],
];

const KNOWN_FUNCTIONS = new Set([
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
  'atan2',
  'sinh',
  'cosh',
  'tanh',
  'exp',
  'ln',
  'log',
  'log10',
  'log2',
  'sqrt',
  'cbrt',
  'abs',
  'sign',
  'floor',
  'ceil',
  'round',
  'pow',
  'min',
  'max',
  'sinc',
  'heaviside',
  'step',
  'clamp',
]);

/**
 * Expand a user variable map with Greek <-> ASCII aliases and case fallbacks
 * so expressions like `A*sin(ωx + φ)` match params named `w`/`omega`/`ω` and `phi`/`φ`.
 */
export function expandMathVars(rawVars: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [rawKey, val] of Object.entries(rawVars)) {
    if (!Number.isFinite(val)) continue;
    const key = rawKey.trim();
    if (!key) continue;
    out[key] = val;
    for (const group of GREEK_ALIAS_GROUPS) {
      if (group.includes(key)) {
        for (const alias of group) {
          if (!(alias in out)) out[alias] = val;
        }
      }
    }
  }
  // Case-insensitive fallback lookup entries (only if not colliding with existing exact key)
  for (const [k, v] of Object.entries({ ...out })) {
    const lower = k.toLowerCase();
    if (!(lower in out)) out[lower] = v;
  }
  return out;
}

type RawTok =
  | { type: 'num'; val: number }
  | { type: 'id'; val: string }
  | { type: 'op'; val: string };

function isIdentStart(ch: string): boolean {
  return /[a-zA-Z_ωφϕθαβγδΔεϵζηλμνξρστψΩπ]/.test(ch);
}

function isIdentChar(ch: string): boolean {
  return /[a-zA-Z0-9_ωφϕθαβγδΔεϵζηλμνξρστψΩπ]/.test(ch);
}

function normalizeMathExpr(rawExpr: string): string {
  let s = String(rawExpr || '').trim();
  if (!s) return '';
  // Strip wrapping $...$ or \(...\) if model accidentally passed LaTeX delimiters
  s = s.replace(/^\$\$?|\$\$?$/g, '').replace(/^\\\(|\\\)$/g, '').trim();
  // Strip leading `y = `, `f(x) = `, `y(t) = `
  s = s.replace(/^[a-zA-Z_][a-zA-Z0-9_]*\s*(?:\([^)]*\))?\s*=\s*/, '');
  // Strip `Math.` prefixes
  s = s.replace(/\bMath\./g, '');
  // Convert basic LaTeX macros if model slips them into expr (operators first with spaces so adjacent macros never glue!)
  s = s
    .replace(/\\cdot\b|\\times\b/g, ' * ')
    .replace(/\\sin\b/g, ' sin')
    .replace(/\\cos\b/g, ' cos')
    .replace(/\\tan\b/g, ' tan')
    .replace(/\\exp\b/g, ' exp')
    .replace(/\\ln\b/g, ' ln')
    .replace(/\\log\b/g, ' log')
    .replace(/\\sqrt\b/g, ' sqrt')
    .replace(/\\pi\b/g, ' PI ')
    .replace(/\\omega\b/g, ' ω ')
    .replace(/\\phi\b|\\varphi\b/g, ' φ ')
    .replace(/\\theta\b/g, ' θ ')
    .replace(/\\alpha\b/g, ' α ')
    .replace(/\\beta\b/g, ' β ')
    .replace(/\\gamma\b/g, ' γ ')
    .replace(/\\lambda\b/g, ' λ ');
  // Normalize unicode operators & superscripts
  s = s
    .replace(/\*\*/g, '^')
    .replace(/[·×⋅∗]/g, '*')
    .replace(/[−–—]/g, '-')
    .replace(/÷/g, '/')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/⁴/g, '^4')
    .replace(/[｛{]/g, '(')
    .replace(/[｝}]/g, ')')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/，/g, ',');
  return s.trim();
}

/**
 * Split composite implicit-multiplication identifiers like `ωx`, `wx`, `2pi` or `Asin`
 * into individual known symbols/functions when the whole token isn't directly known.
 */
function splitCompositeIdent(
  ident: string,
  vars: Record<string, number>,
  nextIsLParen: boolean
): RawTok[] {
  const lower = ident.toLowerCase();
  if (
    ident in vars ||
    lower in vars ||
    KNOWN_FUNCTIONS.has(lower) ||
    lower === 'pi' ||
    ident === 'π' ||
    lower === 'e'
  ) {
    return [{ type: 'id', val: ident }];
  }

  // Build sorted candidate dictionary (longest first) from known vars, constants & functions
  const candidates = new Set<string>([
    'PI',
    'pi',
    'π',
    'e',
    'E',
    'x',
    't',
    'y',
    ...Object.keys(vars),
  ]);
  if (nextIsLParen) {
    for (const fn of KNOWN_FUNCTIONS) candidates.add(fn);
  }
  const sorted = Array.from(candidates)
    .filter((c) => c.length > 0)
    .sort((a, b) => b.length - a.length);

  const pieces: string[] = [];
  let idx = 0;
  while (idx < ident.length) {
    let matched = '';
    for (const cand of sorted) {
      if (ident.startsWith(cand, idx)) {
        // Only allow function match at the very end when followed by `(`
        if (KNOWN_FUNCTIONS.has(cand.toLowerCase()) && !(cand in vars)) {
          if (nextIsLParen && idx + cand.length === ident.length) {
            matched = cand;
            break;
          }
          continue;
        }
        matched = cand;
        break;
      }
    }
    if (!matched) {
      return [{ type: 'id', val: ident }];
    }
    pieces.push(matched);
    idx += matched.length;
  }

  if (pieces.length <= 1) return [{ type: 'id', val: ident }];

  const result: RawTok[] = [];
  for (let p = 0; p < pieces.length; p++) {
    if (p > 0) result.push({ type: 'op', val: '*' });
    result.push({ type: 'id', val: pieces[p] });
  }
  return result;
}

export function evaluateMath(rawExpr: string, rawVars: Record<string, number>): number {
  const expr = normalizeMathExpr(rawExpr);
  if (!expr) return Number.NaN;

  const vars = expandMathVars(rawVars);
  const rawTokens: RawTok[] = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let s = '';
      while (i < expr.length && /[0-9.]/.test(expr[i])) {
        s += expr[i];
        i += 1;
      }
      // Scientific notation only when `e`/`E` is followed by +/- or digit
      if (
        i < expr.length &&
        (expr[i] === 'e' || expr[i] === 'E') &&
        ((expr[i + 1] === '+' || expr[i + 1] === '-') && /[0-9]/.test(expr[i + 2] || '') ||
          /[0-9]/.test(expr[i + 1] || ''))
      ) {
        s += expr[i];
        i += 1;
        if (expr[i] === '+' || expr[i] === '-') {
          s += expr[i];
          i += 1;
        }
        while (i < expr.length && /[0-9]/.test(expr[i])) {
          s += expr[i];
          i += 1;
        }
      }
      const num = Number(s);
      if (!Number.isFinite(num)) return Number.NaN;
      rawTokens.push({ type: 'num', val: num });
      continue;
    }
    if (isIdentStart(ch)) {
      let s = '';
      while (i < expr.length && isIdentChar(expr[i])) {
        s += expr[i];
        i += 1;
      }
      rawTokens.push({ type: 'id', val: s });
      continue;
    }
    if ('+-*/^(),'.includes(ch)) {
      rawTokens.push({ type: 'op', val: ch });
      i += 1;
      continue;
    }
    return Number.NaN;
  }

  // Pass 1: Split composite identifiers (e.g. `ωx` -> `ω * x`, `2pi` handled in pass 2)
  const expanded: RawTok[] = [];
  for (let idx = 0; idx < rawTokens.length; idx++) {
    const tok = rawTokens[idx];
    if (tok.type === 'id') {
      const next = rawTokens[idx + 1];
      const nextIsLParen = Boolean(next && next.type === 'op' && next.val === '(');
      expanded.push(...splitCompositeIdent(tok.val, vars, nextIsLParen));
    } else {
      expanded.push(tok);
    }
  }

  // Pass 2: Insert implicit `*` where mathematically unambiguous:
  // num -> id | `(`
  // `)` -> num | id | `(`
  // id (non-function) -> num | id | `(`
  const tokens: RawTok[] = [];
  for (let idx = 0; idx < expanded.length; idx++) {
    const cur = expanded[idx];
    const prev = tokens[tokens.length - 1];
    if (prev) {
      const prevIsValueEnd =
        prev.type === 'num' ||
        (prev.type === 'op' && prev.val === ')') ||
        (prev.type === 'id' &&
          !(KNOWN_FUNCTIONS.has(prev.val.toLowerCase()) && cur.type === 'op' && cur.val === '('));
      const curIsValueStart =
        cur.type === 'num' ||
        cur.type === 'id' ||
        (cur.type === 'op' && cur.val === '(');
      if (prevIsValueEnd && curIsValueStart) {
        tokens.push({ type: 'op', val: '*' });
      }
    }
    tokens.push(cur);
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const parseExpr = (): number => {
    let left = parseTerm();
    while (peek()?.type === 'op' && (peek()!.val === '+' || peek()!.val === '-')) {
      const op = consume().val;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parseUnary();
    while (peek()?.type === 'op' && (peek()!.val === '*' || peek()!.val === '/')) {
      const op = consume().val;
      const right = parseUnary();
      left = op === '*' ? left * right : right === 0 ? Number.NaN : left / right;
    }
    return left;
  };

  const parseUnary = (): number => {
    if (peek()?.type === 'op' && (peek()!.val === '+' || peek()!.val === '-')) {
      const op = consume().val;
      const v = parseUnary();
      return op === '-' ? -v : v;
    }
    return parsePower();
  };

  const parsePower = (): number => {
    const base = parsePrimary();
    if (peek()?.type === 'op' && peek()!.val === '^') {
      consume();
      const exp = parseUnary();
      return Math.pow(base, exp);
    }
    return base;
  };

  const callFn = (name: string, args: number[]): number => {
    const a = args[0] ?? Number.NaN;
    const b = args[1] ?? Number.NaN;
    const c = args[2] ?? Number.NaN;
    switch (name.toLowerCase()) {
      case 'sin': return Math.sin(a);
      case 'cos': return Math.cos(a);
      case 'tan': return Math.tan(a);
      case 'asin': return Math.asin(a);
      case 'acos': return Math.acos(a);
      case 'atan': return Math.atan(a);
      case 'atan2': return Math.atan2(a, b);
      case 'sinh': return Math.sinh(a);
      case 'cosh': return Math.cosh(a);
      case 'tanh': return Math.tanh(a);
      case 'exp': return Math.exp(a);
      case 'ln':
      case 'log': return Math.log(a);
      case 'log10': return Math.log10(a);
      case 'log2': return Math.log2(a);
      case 'sqrt': return Math.sqrt(a);
      case 'cbrt': return Math.cbrt(a);
      case 'abs': return Math.abs(a);
      case 'sign': return Math.sign(a);
      case 'floor': return Math.floor(a);
      case 'ceil': return Math.ceil(a);
      case 'round': return Math.round(a);
      case 'pow': return Math.pow(a, b);
      case 'min': return Math.min(...args);
      case 'max': return Math.max(...args);
      case 'sinc': return Math.abs(a) < 1e-9 ? 1 : Math.sin(a) / a;
      case 'heaviside':
      case 'step': return a >= 0 ? 1 : 0;
      case 'clamp': return Math.min(Math.max(a, b), c);
      default: return Number.NaN;
    }
  };

  const parsePrimary = (): number => {
    const tok = peek();
    if (!tok) return Number.NaN;
    if (tok.type === 'num') {
      consume();
      return tok.val;
    }
    if (tok.type === 'id') {
      consume();
      if (peek()?.type === 'op' && peek()!.val === '(') {
        consume();
        const args: number[] = [];
        if (!(peek()?.type === 'op' && peek()!.val === ')')) {
          args.push(parseExpr());
          while (peek()?.type === 'op' && peek()!.val === ',') {
            consume();
            args.push(parseExpr());
          }
        }
        if (peek()?.type === 'op' && peek()!.val === ')') consume();
        return callFn(tok.val, args);
      }
      if (tok.val in vars) return vars[tok.val];
      const lower = tok.val.toLowerCase();
      if (lower in vars) return vars[lower];
      if (lower === 'pi' || tok.val === 'π') return Math.PI;
      if (lower === 'e') return Math.E;
      return Number.NaN;
    }
    if (tok.type === 'op' && tok.val === '(') {
      consume();
      const val = parseExpr();
      if (peek()?.type === 'op' && peek()!.val === ')') consume();
      return val;
    }
    return Number.NaN;
  };

  try {
    const res = parseExpr();
    return Number.isFinite(res) ? res : Number.NaN;
  } catch {
    return Number.NaN;
  }
}

export function formatMathNum(v: number): string {
  if (!Number.isFinite(v)) return '—';
  if (Math.abs(v) < 1e-9) return '0';
  if (Math.abs(v) >= 10000 || (Math.abs(v) > 0 && Math.abs(v) < 0.001)) {
    return v.toExponential(3);
  }
  return Number(v.toFixed(3)).toString();
}
