import { AlertCircle, Lock, Pause, Play, RotateCcw, SlidersHorizontal, Unlock } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { evaluateMath, expandMathVars, formatMathNum } from '../../lib/mathEval';
import type { FormulaLabWidget } from '../../types';
import { MarkdownContent } from '../MarkdownContent';

function niceCeil(val: number): number {
  if (!Number.isFinite(val) || val <= 0) return 1;
  const exp = Math.floor(Math.log10(val));
  const pow = Math.pow(10, exp);
  const norm = val / pow;
  const nice = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 4 ? 4 : norm <= 5 ? 5 : norm <= 8 ? 8 : 10;
  return Number((nice * pow).toPrecision(6));
}

function formatTick(v: number): string {
  if (!Number.isFinite(v) || Math.abs(v) < 1e-9) return '0';
  if (Math.abs(v) >= 10000 || Math.abs(v) < 0.001) return v.toExponential(1);
  return Number(v.toFixed(2)).toString();
}

function normalizeDisplayLatex(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^\$\$|\$\$$/g, '')
    .replace(/^\\\[|\\\]$/g, '')
    .replace(/^\$|\$$/g, '')
    .trim();
  return `\n$$\n${cleaned}\n$$\n`;
}

function buildVarMap(
  params: FormulaLabWidget['params'],
  values: Record<string, number>
): Record<string, number> {
  const raw: Record<string, number> = {};
  for (const p of params) {
    const v = values[p.name] ?? p.defaultValue;
    raw[p.name] = v;
    // Also alias single-letter label symbols like "振幅 A" -> A, "角频率 ω" -> ω
    const symMatch = p.label.match(/([a-zA-ZωφϕθαβγδΔελμστρΩ])\s*$/);
    if (symMatch && !(symMatch[1] in raw)) {
      raw[symMatch[1]] = v;
    }
  }
  return expandMathVars(raw);
}

interface FormulaLabCardProps {
  widget: FormulaLabWidget;
  onUpdate?: (next: FormulaLabWidget) => void;
}

export function FormulaLabCard({ widget, onUpdate }: FormulaLabCardProps) {
  const params = widget.params || [];
  const initialValues = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of params) map[p.name] = p.defaultValue;
    return map;
  }, [params]);

  const [values, setValues] = useState<Record<string, number>>(
    () => ({ ...initialValues, ...(widget.currentValues || {}) })
  );
  const [lockYAxis, setLockYAxis] = useState(true);
  const [animating, setAnimating] = useState(false);
  const [hoverX, setHoverX] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const animDirRef = useRef(1);
  const persistTimerRef = useRef<number | null>(null);

  const schedulePersist = (nextVals: Record<string, number>) => {
    if (!onUpdate) return;
    if (persistTimerRef.current) window.clearTimeout(persistTimerRef.current);
    persistTimerRef.current = window.setTimeout(() => {
      onUpdate({ ...widget, currentValues: nextVals });
    }, 450);
  };

  useEffect(() => {
    return () => {
      if (persistTimerRef.current) window.clearTimeout(persistTimerRef.current);
    };
  }, []);

  const animParam = useMemo(() => {
    if (params.length === 0) return null;
    const phase = params.find((p) =>
      /phi|phase|theta|time|shift|^t$|φ|θ|初相|相位/i.test(`${p.name} ${p.label}`)
    );
    return phase || params[params.length - 1];
  }, [params]);

  useEffect(() => {
    if (!animating || !animParam) return;
    let rafId = 0;
    let lastTs = performance.now();
    const isPhase = /phi|phase|theta|φ|θ|初相|相位/i.test(`${animParam.name} ${animParam.label}`);
    const span = Math.max(0.001, animParam.max - animParam.min);
    const speed = isPhase ? span / 4.2 : span / 3.8;

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      setValues((prev) => {
        const cur = prev[animParam.name] ?? animParam.defaultValue;
        let next = cur + animDirRef.current * speed * dt;
        if (isPhase) {
          if (next > animParam.max) next = animParam.min + (next - animParam.max);
        } else {
          if (next >= animParam.max) {
            next = animParam.max;
            animDirRef.current = -1;
          } else if (next <= animParam.min) {
            next = animParam.min;
            animDirRef.current = 1;
          }
        }
        return { ...prev, [animParam.name]: Number(next.toFixed(3)) };
      });
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [animating, animParam]);

  const activeVars = useMemo(() => buildVarMap(params, values), [params, values]);
  const defaultVars = useMemo(() => buildVarMap(params, initialValues), [params, initialValues]);

  const lockedYRange = useMemo(() => {
    const plot = widget.plot;
    if (!plot || !plot.expr) return { yMin: -5, yMax: 5 };
    const xMin = Number.isFinite(plot.xMin) ? plot.xMin : -5;
    const xMax = Number.isFinite(plot.xMax) && plot.xMax > xMin ? plot.xMax : xMin + 10;

    const testConfigs: Array<Record<string, number>> = [defaultVars];
    const allMax: Record<string, number> = { ...initialValues };
    const allMin: Record<string, number> = { ...initialValues };
    for (const p of params) {
      allMax[p.name] = Math.abs(p.max) >= Math.abs(p.min) ? p.max : p.min;
      allMin[p.name] = p.min;
      testConfigs.push(buildVarMap(params, { ...initialValues, [p.name]: p.max }));
      testConfigs.push(buildVarMap(params, { ...initialValues, [p.name]: p.min }));
    }
    testConfigs.push(buildVarMap(params, allMax));
    testConfigs.push(buildVarMap(params, allMin));

    let minV = Number.POSITIVE_INFINITY;
    let maxV = Number.NEGATIVE_INFINITY;
    const sampleCount = 96;
    for (const cfg of testConfigs) {
      for (let i = 0; i <= sampleCount; i++) {
        const x = xMin + ((xMax - xMin) * i) / sampleCount;
        const y = evaluateMath(plot.expr, { ...cfg, x, t: x });
        if (Number.isFinite(y) && Math.abs(y) < 1e4) {
          if (y < minV) minV = y;
          if (y > maxV) maxV = y;
        }
      }
    }

    if (!Number.isFinite(minV) || !Number.isFinite(maxV)) return { yMin: -5, yMax: 5 };
    if (Math.abs(maxV - minV) < 1e-6) return { yMin: minV - 2, yMax: maxV + 2 };

    if (minV < 0 && maxV > 0) {
      const absBound = niceCeil(Math.max(Math.abs(minV), Math.abs(maxV)) * 1.05);
      return { yMin: -absBound, yMax: absBound };
    }
    const pad = (maxV - minV) * 0.12;
    const upper = niceCeil(maxV + pad);
    const lower = minV >= 0 ? 0 : -niceCeil(Math.abs(minV - pad));
    return { yMin: lower, yMax: upper };
  }, [widget.plot, params, initialValues, defaultVars]);

  const computedOutputs = useMemo(() => {
    return (widget.outputs || []).map((out) => ({
      ...out,
      value: evaluateMath(out.expr, activeVars),
    }));
  }, [widget.outputs, activeVars]);

  const plotData = useMemo(() => {
    const plot = widget.plot;
    if (!plot || !plot.expr) return null;
    const xMin = Number.isFinite(plot.xMin) ? plot.xMin : -5;
    const xMax = Number.isFinite(plot.xMax) && plot.xMax > xMin ? plot.xMax : xMin + 10;
    const samples = 240;

    const sampleCurve = (vars: Record<string, number>) => {
      const pts: Array<{ x: number; y: number }> = [];
      let lo = Number.POSITIVE_INFINITY;
      let hi = Number.NEGATIVE_INFINITY;
      let validCount = 0;
      for (let i = 0; i <= samples; i++) {
        const x = xMin + ((xMax - xMin) * i) / samples;
        const y = evaluateMath(plot.expr, { ...vars, x, t: x });
        if (Number.isFinite(y) && Math.abs(y) < 1e6) {
          pts.push({ x, y });
          validCount += 1;
          if (y < lo) lo = y;
          if (y > hi) hi = y;
        } else {
          pts.push({ x, y: Number.NaN });
        }
      }
      return { pts, lo, hi, validCount };
    };

    const cur = sampleCurve(activeVars);
    const base = sampleCurve(defaultVars);

    let yMin: number;
    let yMax: number;
    if (lockYAxis) {
      yMin = lockedYRange.yMin;
      yMax = lockedYRange.yMax;
    } else if (!Number.isFinite(cur.lo) || !Number.isFinite(cur.hi)) {
      yMin = -2;
      yMax = 2;
    } else if (cur.lo < 0 && cur.hi > 0) {
      const b = niceCeil(Math.max(Math.abs(cur.lo), Math.abs(cur.hi)) * 1.1);
      yMin = -b;
      yMax = b;
    } else {
      const pad = Math.max(0.5, (cur.hi - cur.lo) * 0.15);
      yMin = cur.lo - pad;
      yMax = cur.hi + pad;
    }

    const W = 540;
    const H = 236;
    const padL = 46;
    const padR = 16;
    const padT = 16;
    const padB = 28;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const toSvgX = (x: number) => padL + ((x - xMin) / (xMax - xMin)) * plotW;
    const toSvgY = (y: number) => {
      const clamped = Math.max(yMin - (yMax - yMin) * 0.25, Math.min(yMax + (yMax - yMin) * 0.25, y));
      return padT + ((yMax - clamped) / (yMax - yMin)) * plotH;
    };

    const buildPaths = (pts: Array<{ x: number; y: number }>) => {
      const segs: string[] = [];
      let seg = '';
      for (const pt of pts) {
        if (!Number.isFinite(pt.y)) {
          if (seg) {
            segs.push(seg);
            seg = '';
          }
          continue;
        }
        const sx = toSvgX(pt.x).toFixed(1);
        const sy = toSvgY(pt.y).toFixed(1);
        seg += seg ? ` L${sx},${sy}` : `M${sx},${sy}`;
      }
      if (seg) segs.push(seg);
      return segs;
    };

    const zeroX = xMin <= 0 && xMax >= 0 ? toSvgX(0) : null;
    const zeroY = yMin <= 0 && yMax >= 0 ? toSvgY(0) : null;
    const fillBaseY = zeroY ?? padT + plotH;

    const activeSegments = buildPaths(cur.pts);
    const baselineSegments = buildPaths(base.pts);
    const areaPath =
      activeSegments.length === 1 && cur.validCount >= 2
        ? `${activeSegments[0]} L${toSvgX(xMax).toFixed(1)},${fillBaseY.toFixed(1)} L${toSvgX(xMin).toFixed(1)},${fillBaseY.toFixed(1)} Z`
        : null;

    let hoverPoint: { x: number; y: number; sx: number; sy: number } | null = null;
    if (hoverX !== null && hoverX >= xMin && hoverX <= xMax) {
      const hy = evaluateMath(plot.expr, { ...activeVars, x: hoverX, t: hoverX });
      if (Number.isFinite(hy)) {
        hoverPoint = { x: hoverX, y: hy, sx: toSvgX(hoverX), sy: toSvgY(hy) };
      }
    }

    return {
      W,
      H,
      padL,
      padR,
      padT,
      padB,
      plotW,
      plotH,
      xMin,
      xMax,
      yMin,
      yMax,
      zeroX,
      zeroY,
      activeSegments,
      baselineSegments,
      areaPath,
      hoverPoint,
      validCount: cur.validCount,
      expr: plot.expr,
      xLabel: plot.xLabel || 'x',
      yLabel: plot.yLabel || 'y',
    };
  }, [widget.plot, activeVars, defaultVars, lockYAxis, lockedYRange, hoverX]);

  const handleSvgPointer = (clientX: number) => {
    if (!svgRef.current || !plotData) return;
    const rect = svgRef.current.getBoundingClientRect();
    const relSvgX = ((clientX - rect.left) / rect.width) * plotData.W;
    const ratio = (relSvgX - plotData.padL) / plotData.plotW;
    if (ratio < 0 || ratio > 1) {
      setHoverX(null);
      return;
    }
    setHoverX(plotData.xMin + ratio * (plotData.xMax - plotData.xMin));
  };

  const gradId = useMemo(
    () => `pgpt-grad-${widget.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8)}`,
    [widget.id]
  );

  return (
    <div className="pgpt-card my-3">
      <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between flex-wrap gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
            <span className="text-[14px] font-semibold text-[var(--text-strong)] tracking-tight truncate">
              {widget.title}
            </span>
          </div>
          {widget.subtitle && (
            <p className="text-xs text-[var(--text-muted)] mt-0.5 pl-6">{widget.subtitle}</p>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {animParam && (
            <button
              type="button"
              onClick={() => setAnimating((v) => !v)}
              title={animating ? '暂停动画' : `实时动态演示「${animParam.label}」变化`}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                animating
                  ? 'bg-[var(--text-strong)] text-[var(--bg-main)]'
                  : 'border border-[var(--border-strong)] bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)]'
              }`}
            >
              {animating ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              <span>{animating ? '暂停' : '动态演示'}</span>
            </button>
          )}

          {plotData && (
            <button
              type="button"
              onClick={() => setLockYAxis((v) => !v)}
              title={
                lockYAxis
                  ? '已锁定 Y 轴刻度（拉动振幅可直接观察高低缩放）'
                  : '当前为自适应 Y 轴（点击锁定刻度）'
              }
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] transition-colors cursor-pointer ${
                lockYAxis
                  ? 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-strong)] font-medium'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-main)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {lockYAxis ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
              <span>{lockYAxis ? '固定坐标' : '自适应'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setAnimating(false);
              setValues(initialValues);
              schedulePersist(initialValues);
            }}
            title="恢复默认参数"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] text-[11px] text-[var(--text-secondary)] cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" /> 重置
          </button>
        </div>
      </div>

      <div className="p-4 space-y-3.5">
        {widget.formulaLatex && (
          <div className="formula-banner rounded-xl bg-[var(--bg-main)]/80 border border-[var(--border-subtle)] px-4 py-2 text-center overflow-x-auto">
            <MarkdownContent content={normalizeDisplayLatex(widget.formulaLatex)} compact />
          </div>
        )}

        {plotData && (
          <div className="relative rounded-xl bg-[var(--bg-main)] border border-[var(--border-subtle)] p-2 overflow-hidden">
            {plotData.validCount === 0 && (
              <div className="mb-2 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-700 dark:text-amber-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>表达式 <code className="font-mono">{plotData.expr}</code> 在当前区间暂无实数解，请检查参数范围或表达式变量名。</span>
              </div>
            )}
            {plotData.hoverPoint && (
              <div className="absolute top-2.5 right-3 z-10 px-2.5 py-0.5 rounded-full bg-[var(--bg-surface)]/95 border border-[var(--border-subtle)] text-[11px] font-mono tabular-nums text-[var(--text-strong)] shadow-xs pointer-events-none">
                {plotData.xLabel}={formatMathNum(plotData.hoverPoint.x)}, {plotData.yLabel}=
                {formatMathNum(plotData.hoverPoint.y)}
              </div>
            )}
            <svg
              ref={svgRef}
              viewBox={`0 0 ${plotData.W} ${plotData.H}`}
              onMouseMove={(e) => handleSvgPointer(e.clientX)}
              onMouseLeave={() => setHoverX(null)}
              onTouchMove={(e) => {
                if (e.touches[0]) handleSvgPointer(e.touches[0].clientX);
              }}
              onTouchEnd={() => setHoverX(null)}
              className="w-full h-auto block select-none cursor-crosshair"
            >
              <defs>
                <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#6366f1" stopOpacity="0.24" />
                  <stop offset="100%" stopColor="#6366f1" stopOpacity="0.01" />
                </linearGradient>
                <clipPath id={`${gradId}-clip`}>
                  <rect
                    x={plotData.padL}
                    y={plotData.padT}
                    width={plotData.plotW}
                    height={plotData.plotH}
                  />
                </clipPath>
              </defs>

              {[0, 0.25, 0.5, 0.75, 1].map((t, i) => {
                const y = plotData.padT + t * plotData.plotH;
                const val = plotData.yMax - t * (plotData.yMax - plotData.yMin);
                return (
                  <g key={i}>
                    <line
                      x1={plotData.padL}
                      y1={y}
                      x2={plotData.W - plotData.padR}
                      y2={y}
                      stroke="currentColor"
                      strokeOpacity="0.09"
                      strokeDasharray="3 3"
                    />
                    <text
                      x={plotData.padL - 7}
                      y={y + 3.5}
                      textAnchor="end"
                      fontSize="10"
                      fill="currentColor"
                      opacity="0.58"
                    >
                      {formatTick(val)}
                    </text>
                  </g>
                );
              })}

              {plotData.zeroY !== null && (
                <line
                  x1={plotData.padL}
                  y1={plotData.zeroY}
                  x2={plotData.W - plotData.padR}
                  y2={plotData.zeroY}
                  stroke="currentColor"
                  strokeOpacity="0.3"
                />
              )}
              {plotData.zeroX !== null && (
                <line
                  x1={plotData.zeroX}
                  y1={plotData.padT}
                  x2={plotData.zeroX}
                  y2={plotData.H - plotData.padB}
                  stroke="currentColor"
                  strokeOpacity="0.3"
                />
              )}

              <g clipPath={`url(#${gradId}-clip)`}>
                {plotData.baselineSegments.map((d, idx) => (
                  <path
                    key={`base-${idx}`}
                    d={d}
                    fill="none"
                    stroke="currentColor"
                    strokeOpacity="0.22"
                    strokeWidth="1.4"
                    strokeDasharray="4 4"
                  />
                ))}

                {plotData.areaPath && <path d={plotData.areaPath} fill={`url(#${gradId})`} />}

                {plotData.activeSegments.map((d, idx) => (
                  <path
                    key={`cur-${idx}`}
                    d={d}
                    fill="none"
                    stroke="#6366f1"
                    strokeWidth="2.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ))}

                {plotData.hoverPoint && (
                  <g>
                    <line
                      x1={plotData.hoverPoint.sx}
                      y1={plotData.padT}
                      x2={plotData.hoverPoint.sx}
                      y2={plotData.H - plotData.padB}
                      stroke="#6366f1"
                      strokeOpacity="0.45"
                      strokeDasharray="3 3"
                    />
                    <circle
                      cx={plotData.hoverPoint.sx}
                      cy={plotData.hoverPoint.sy}
                      r="4.5"
                      fill="#6366f1"
                      stroke="#ffffff"
                      strokeWidth="1.8"
                    />
                  </g>
                )}
              </g>

              <text x={plotData.padL} y={plotData.H - 8} fontSize="10" fill="currentColor" opacity="0.6">
                {formatTick(plotData.xMin)}
              </text>
              <text
                x={(plotData.padL + plotData.W - plotData.padR) / 2}
                y={plotData.H - 8}
                textAnchor="middle"
                fontSize="10"
                fill="currentColor"
                opacity="0.6"
              >
                {plotData.xLabel}（虚线为初始基准）
              </text>
              <text
                x={plotData.W - plotData.padR}
                y={plotData.H - 8}
                textAnchor="end"
                fontSize="10"
                fill="currentColor"
                opacity="0.6"
              >
                {formatTick(plotData.xMax)}
              </text>
            </svg>
          </div>
        )}

        {params.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {params.map((p) => {
              const curVal = values[p.name] ?? p.defaultValue;
              const step = p.step || (p.max - p.min) / 100 || 0.1;
              return (
                <div
                  key={p.name}
                  className="rounded-xl bg-[var(--bg-main)] border border-[var(--border-subtle)] px-3 py-2 space-y-1"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--text-secondary)]">{p.label}</span>
                    <span className="font-mono font-bold tabular-nums text-indigo-600 dark:text-indigo-400">
                      {formatMathNum(curVal)}
                      {p.unit ? ` ${p.unit}` : ''}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={p.min}
                    max={p.max}
                    step={step}
                    value={curVal}
                    onChange={(e) => {
                      const nextVals = { ...values, [p.name]: Number(e.target.value) };
                      setValues(nextVals);
                      schedulePersist(nextVals);
                    }}
                    className="w-full accent-indigo-500 cursor-pointer"
                  />
                </div>
              );
            })}
          </div>
        )}

        {computedOutputs.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {computedOutputs.map((out, i) => (
              <div
                key={i}
                className="rounded-xl bg-[var(--bg-main)] border border-[var(--border-subtle)] px-3 py-2 text-center"
              >
                <div className="text-[11px] text-[var(--text-muted)] truncate">{out.label}</div>
                <div className="text-sm font-bold font-mono tabular-nums mt-0.5 text-[var(--text-strong)]">
                  {formatMathNum(out.value)}
                  {out.unit ? <span className="text-[11px] font-normal ml-0.5">{out.unit}</span> : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
