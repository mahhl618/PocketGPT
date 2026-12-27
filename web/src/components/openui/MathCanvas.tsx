import { defineComponent } from '@openuidev/react-lang';
import {
  Circle,
  Coordinates,
  LaTeX,
  Line,
  Mafs,
  MovablePoint,
  Plot,
  Point,
  Polygon,
  Text,
  Vector,
  labelPi,
} from 'mafs';
import { Compass, Hand, RotateCcw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { z } from 'zod/v4';
import { evaluateMath, formatMathNum } from '../../lib/mathEval';

const PALETTE = ['#6366f1', '#10b981', '#f59e0b', '#ec4899', '#06b6d4', '#8b5cf6'];

const CurveSchema = z.object({
  expr: z.string().optional(),
  xExpr: z.string().optional(),
  yExpr: z.string().optional(),
  tRange: z.array(z.number()).optional(),
  color: z.string().optional(),
  label: z.string().optional(),
  dashed: z.boolean().optional(),
  showTangent: z.boolean().optional(),
});

const VectorItemSchema = z.object({
  tail: z.array(z.number()).optional(),
  tip: z.array(z.number()),
  color: z.string().optional(),
  label: z.string().optional(),
});

const PointItemSchema = z.object({
  x: z.number(),
  y: z.number(),
  color: z.string().optional(),
  label: z.string().optional(),
  draggable: z.boolean().optional(),
  snapToCurve: z.number().optional(),
  showTangent: z.boolean().optional(),
});

const ShapeItemSchema = z.object({
  kind: z.enum(['circle', 'segment', 'polygon']),
  center: z.array(z.number()).optional(),
  radius: z.number().optional(),
  from: z.array(z.number()).optional(),
  to: z.array(z.number()).optional(),
  points: z.array(z.array(z.number())).optional(),
  color: z.string().optional(),
  dashed: z.boolean().optional(),
});

const RiemannSchema = z.object({
  curveIndex: z.number().optional(),
  from: z.number(),
  to: z.number(),
  n: z.number(),
  method: z.enum(['left', 'right', 'mid']).optional(),
  color: z.string().optional(),
});

const LabelItemSchema = z.object({
  x: z.number(),
  y: z.number(),
  text: z.string(),
  tex: z.boolean().optional(),
  color: z.string().optional(),
});

const MathCanvasSchema = z.object({
  title: z.string().optional(),
  xRange: z.array(z.number()).optional(),
  yRange: z.array(z.number()).optional(),
  grid: z.enum(['cartesian', 'polar', 'trig']).optional(),
  curves: z.array(CurveSchema).optional(),
  vars: z.record(z.string(), z.number()).optional(),
  vectors: z.array(VectorItemSchema).optional(),
  points: z.array(PointItemSchema).optional(),
  shapes: z.array(ShapeItemSchema).optional(),
  riemann: RiemannSchema.optional(),
  labels: z.array(LabelItemSchema).optional(),
  height: z.number().optional(),
});

type MathCanvasProps = z.infer<typeof MathCanvasSchema>;

function safeColor(c: string | undefined, idx: number): string {
  if (!c) return PALETTE[idx % PALETTE.length];
  const map: Record<string, string> = {
    blue: '#6366f1',
    indigo: '#6366f1',
    green: '#10b981',
    emerald: '#10b981',
    red: '#f43f5e',
    rose: '#f43f5e',
    orange: '#f59e0b',
    amber: '#f59e0b',
    purple: '#8b5cf6',
    violet: '#8b5cf6',
    pink: '#ec4899',
    cyan: '#06b6d4',
    teal: '#14b8a6',
    chart1: '#6366f1',
    chart2: '#10b981',
    chart3: '#8b5cf6',
    chart4: '#f59e0b',
    chart5: '#ec4899',
    chart6: '#06b6d4',
  };
  return map[c.toLowerCase()] || c;
}

function MathCanvasInner(props: MathCanvasProps) {
  const [viewResetKey, setViewResetKey] = useState(0);
  const [dragPositions, setDragPositions] = useState<Record<number, [number, number]>>({});

  const xMin = Array.isArray(props.xRange) && Number.isFinite(props.xRange[0]) ? props.xRange[0] : -6;
  const xMax =
    Array.isArray(props.xRange) && Number.isFinite(props.xRange[1]) && props.xRange[1] > xMin
      ? props.xRange[1]
      : xMin + 12;
  const yMin = Array.isArray(props.yRange) && Number.isFinite(props.yRange[0]) ? props.yRange[0] : -4;
  const yMax =
    Array.isArray(props.yRange) && Number.isFinite(props.yRange[1]) && props.yRange[1] > yMin
      ? props.yRange[1]
      : yMin + 8;

  const vars = useMemo(() => {
    const out: Record<string, number> = {};
    if (props.vars && typeof props.vars === 'object') {
      for (const [k, v] of Object.entries(props.vars)) {
        if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
      }
    }
    return out;
  }, [props.vars]);

  const curves = Array.isArray(props.curves) ? props.curves : [];
  const points = Array.isArray(props.points) ? props.points : [];
  const vectors = Array.isArray(props.vectors) ? props.vectors : [];
  const shapes = Array.isArray(props.shapes) ? props.shapes : [];
  const labels = Array.isArray(props.labels) ? props.labels : [];

  const evalCurveAt = (curveIdx: number, x: number): number => {
    const c = curves[curveIdx];
    if (!c?.expr) return Number.NaN;
    return evaluateMath(c.expr, { ...vars, x, t: x });
  };

  // Compute Riemann sum rectangles & area if configured
  const riemannData = useMemo(() => {
    const r = props.riemann;
    if (!r) return null;
    const cIdx = r.curveIndex ?? 0;
    const curve = curves[cIdx];
    if (!curve?.expr) return null;
    const from = Number.isFinite(r.from) ? r.from : 0;
    const to = Number.isFinite(r.to) ? r.to : 3;
    const n = Math.max(1, Math.min(80, Math.round(Number.isFinite(r.n) ? r.n : 8)));
    const dx = (to - from) / n;
    if (Math.abs(dx) < 1e-9) return null;

    const rects: Array<{ pts: Array<[number, number]>; area: number }> = [];
    let totalArea = 0;
    for (let i = 0; i < n; i++) {
      const x0 = from + i * dx;
      const x1 = x0 + dx;
      const sampleX = r.method === 'right' ? x1 : r.method === 'mid' ? (x0 + x1) / 2 : x0;
      const y = evaluateMath(curve.expr, { ...vars, x: sampleX, t: sampleX });
      if (!Number.isFinite(y)) continue;
      const area = y * dx;
      totalArea += area;
      rects.push({
        pts: [
          [x0, 0],
          [x1, 0],
          [x1, y],
          [x0, y],
        ],
        area,
      });
    }
    return { rects, totalArea, n, from, to, color: safeColor(r.color, 1) };
  }, [props.riemann, curves, vars]);

  // Compute live readouts for draggable points (and tangent slopes!)
  const draggableReadouts = useMemo(() => {
    const out: Array<{
      idx: number;
      label: string;
      x: number;
      y: number;
      slope?: number;
      color: string;
    }> = [];
    points.forEach((pt, idx) => {
      if (!pt.draggable) return;
      const rawPos = dragPositions[idx] || [pt.x, pt.y];
      let px = rawPos[0];
      let py = rawPos[1];
      let slope: number | undefined;
      if (typeof pt.snapToCurve === 'number' && curves[pt.snapToCurve]?.expr) {
        const snappedY = evalCurveAt(pt.snapToCurve, px);
        if (Number.isFinite(snappedY)) {
          py = snappedY;
          if (pt.showTangent !== false) {
            const h = Math.max(1e-4, (xMax - xMin) * 1e-4);
            const yL = evalCurveAt(pt.snapToCurve, px - h);
            const yR = evalCurveAt(pt.snapToCurve, px + h);
            if (Number.isFinite(yL) && Number.isFinite(yR)) {
              slope = (yR - yL) / (2 * h);
            }
          }
        }
      }
      out.push({
        idx,
        label: pt.label || `P${idx + 1}`,
        x: px,
        y: py,
        slope,
        color: safeColor(pt.color, idx + 2),
      });
    });
    return out;
  }, [points, dragPositions, curves, vars, xMin, xMax]);

  const height = Math.max(220, Math.min(520, Number(props.height) || 320));
  const hasDraggable = points.some((p) => p.draggable);

  return (
    <div className="pgpt-card my-2">
      <div className="px-3.5 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-6 h-6 rounded-lg bg-indigo-500/14 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <Compass className="w-3.5 h-3.5" />
          </span>
          <span className="text-xs sm:text-sm font-bold text-[var(--text-strong)] truncate">
            {props.title || '交互数学坐标系'}
          </span>
          {hasDraggable && (
            <span className="inline-flex items-center gap-1 text-[10.5px] px-2 py-0.5 rounded-full bg-amber-500/12 text-amber-700 dark:text-amber-300 shrink-0">
              <Hand className="w-3 h-3" /> 可直接拖动圆点
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            setDragPositions({});
            setViewResetKey((k) => k + 1);
          }}
          title="复位坐标系与拖拽点"
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] text-[11px] text-[var(--text-secondary)] cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" /> 复位视角
        </button>
      </div>

      {/* Live readout strip for curves legend, Riemann integral, and draggable tangent slopes */}
      {(curves.some((c) => c.label) || riemannData || draggableReadouts.length > 0) && (
        <div className="px-3.5 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-main)]/55 flex items-center flex-wrap gap-2 text-[11.5px]">
          {curves.map(
            (c, idx) =>
              c.label && (
                <span key={`leg-${idx}`} className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                  <span
                    className="w-2.5 h-0.5 rounded-full inline-block"
                    style={{ backgroundColor: safeColor(c.color, idx) }}
                  />
                  <span>{c.label}</span>
                </span>
              )
          )}
          {riemannData && (
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 font-mono tabular-nums font-medium">
              黎曼和 (n={riemannData.n}) ≈ {formatMathNum(riemannData.totalArea)}
            </span>
          )}
          {draggableReadouts.map((dr) => (
            <span
              key={`dr-${dr.idx}`}
              className="px-2 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] font-mono tabular-nums text-[var(--text-strong)]"
            >
              {dr.label}({formatMathNum(dr.x)}, {formatMathNum(dr.y)})
              {dr.slope !== undefined ? ` · 斜率 k = ${formatMathNum(dr.slope)}` : ''}
            </span>
          ))}
        </div>
      )}

      <div className="p-2 bg-[var(--bg-main)] overflow-hidden">
        <Mafs
          key={viewResetKey}
          height={height}
          viewBox={{ x: [xMin, xMax], y: [yMin, yMax] }}
          preserveAspectRatio={false}
          pan
          zoom={{ min: 0.35, max: 6 }}
        >
          {props.grid === 'polar' ? (
            <Coordinates.Polar subdivisions={2} />
          ) : props.grid === 'trig' ? (
            <Coordinates.Cartesian
              xAxis={{ lines: Math.PI / 2, labels: labelPi }}
              yAxis={{ lines: 1 }}
              subdivisions={2}
            />
          ) : (
            <Coordinates.Cartesian subdivisions={2} />
          )}

          {/* Riemann sum rectangles */}
          {riemannData?.rects.map((rect, idx) => (
            <Polygon
              key={`riem-${idx}`}
              points={rect.pts}
              color={riemannData.color}
              fillOpacity={0.22}
              strokeOpacity={0.65}
              weight={1.2}
            />
          ))}

          {/* Shapes (circles, segments, polygons) */}
          {shapes.map((sh, idx) => {
            const col = safeColor(sh.color, idx + 3);
            if (sh.kind === 'circle' && sh.center && sh.center.length >= 2 && Number.isFinite(sh.radius)) {
              return (
                <Circle
                  key={`sh-${idx}`}
                  center={[sh.center[0], sh.center[1]]}
                  radius={Math.abs(sh.radius!)}
                  color={col}
                  strokeStyle={sh.dashed ? 'dashed' : 'solid'}
                />
              );
            }
            if (sh.kind === 'segment' && sh.from && sh.to && sh.from.length >= 2 && sh.to.length >= 2) {
              return (
                <Line.Segment
                  key={`sh-${idx}`}
                  point1={[sh.from[0], sh.from[1]]}
                  point2={[sh.to[0], sh.to[1]]}
                  color={col}
                  style={sh.dashed ? 'dashed' : 'solid'}
                />
              );
            }
            if (sh.kind === 'polygon' && Array.isArray(sh.points) && sh.points.length >= 3) {
              const polyPts = sh.points
                .filter((p) => Array.isArray(p) && p.length >= 2)
                .map((p): [number, number] => [p[0], p[1]]);
              if (polyPts.length >= 3) {
                return (
                  <Polygon
                    key={`sh-${idx}`}
                    points={polyPts}
                    color={col}
                    fillOpacity={0.18}
                    strokeStyle={sh.dashed ? 'dashed' : 'solid'}
                  />
                );
              }
            }
            return null;
          })}

          {/* Mathematical curves (y = f(x) or Parametric (x(t), y(t))) */}
          {curves.map((curve, idx) => {
            const col = safeColor(curve.color, idx);
            if (curve.xExpr && curve.yExpr) {
              const t0 = Array.isArray(curve.tRange) && Number.isFinite(curve.tRange[0]) ? curve.tRange[0] : 0;
              const t1 =
                Array.isArray(curve.tRange) && Number.isFinite(curve.tRange[1])
                  ? curve.tRange[1]
                  : Math.PI * 2;
              return (
                <Plot.Parametric
                  key={`cur-${idx}`}
                  t={[t0, t1]}
                  xy={(t) => {
                    const px = evaluateMath(curve.xExpr!, { ...vars, t, x: t });
                    const py = evaluateMath(curve.yExpr!, { ...vars, t, x: t });
                    return [Number.isFinite(px) ? px : 0, Number.isFinite(py) ? py : 0];
                  }}
                  color={col}
                  style={curve.dashed ? 'dashed' : 'solid'}
                  weight={2.5}
                />
              );
            }
            if (curve.expr) {
              return (
                <Plot.OfX
                  key={`cur-${idx}`}
                  y={(x) => evaluateMath(curve.expr!, { ...vars, x, t: x })}
                  color={col}
                  style={curve.dashed ? 'dashed' : 'solid'}
                  weight={2.6}
                />
              );
            }
            return null;
          })}

          {/* Vectors */}
          {vectors.map((v, idx) => {
            if (!Array.isArray(v.tip) || v.tip.length < 2) return null;
            const tail: [number, number] =
              Array.isArray(v.tail) && v.tail.length >= 2 ? [v.tail[0], v.tail[1]] : [0, 0];
            const tip: [number, number] = [v.tip[0], v.tip[1]];
            const col = safeColor(v.color, idx + 1);
            return (
              <g key={`vec-${idx}`}>
                <Vector tail={tail} tip={tip} color={col} weight={2.4} />
                {v.label && (
                  <Text
                    x={(tail[0] + tip[0]) / 2}
                    y={(tail[1] + tip[1]) / 2}
                    attach="ne"
                    attachDistance={10}
                    size={13}
                    color={col}
                  >
                    {v.label}
                  </Text>
                )}
              </g>
            );
          })}

          {/* Dynamic Tangent Lines for Curve-Snapped Draggable Points */}
          {draggableReadouts.map((dr) =>
            dr.slope !== undefined && Number.isFinite(dr.slope) ? (
              <Line.PointSlope
                key={`tan-${dr.idx}`}
                point={[dr.x, dr.y]}
                slope={dr.slope}
                color={dr.color}
                style="dashed"
                opacity={0.85}
                weight={1.8}
              />
            ) : null
          )}

          {/* Static & Draggable Points */}
          {points.map((pt, idx) => {
            const col = safeColor(pt.color, idx + 2);
            if (!pt.draggable) {
              return (
                <g key={`pt-${idx}`}>
                  <Point x={pt.x} y={pt.y} color={col} />
                  {pt.label && (
                    <Text x={pt.x} y={pt.y} attach="ne" attachDistance={10} size={13} color={col}>
                      {pt.label}
                    </Text>
                  )}
                </g>
              );
            }
            const rawPos = dragPositions[idx] || [pt.x, pt.y];
            const snappedY =
              typeof pt.snapToCurve === 'number' && curves[pt.snapToCurve]?.expr
                ? evalCurveAt(pt.snapToCurve, rawPos[0])
                : rawPos[1];
            const effectivePos: [number, number] = [
              rawPos[0],
              Number.isFinite(snappedY) ? snappedY : rawPos[1],
            ];
            return (
              <g key={`mpt-${idx}`}>
                <MovablePoint
                  point={effectivePos}
                  color={col}
                  constrain={
                    typeof pt.snapToCurve === 'number' && curves[pt.snapToCurve]?.expr
                      ? ([cx]) => {
                          const clampedX = Math.max(xMin, Math.min(xMax, cx));
                          const cy = evalCurveAt(pt.snapToCurve!, clampedX);
                          return [clampedX, Number.isFinite(cy) ? cy : effectivePos[1]];
                        }
                      : undefined
                  }
                  onMove={(nextPos) =>
                    setDragPositions((prev) => ({
                      ...prev,
                      [idx]: [Number(nextPos[0].toFixed(3)), Number(nextPos[1].toFixed(3))],
                    }))
                  }
                />
                {pt.label && (
                  <Text
                    x={effectivePos[0]}
                    y={effectivePos[1]}
                    attach="ne"
                    attachDistance={14}
                    size={13}
                    color={col}
                  >
                    {pt.label}
                  </Text>
                )}
              </g>
            );
          })}

          {/* Text & LaTeX Annotations */}
          {labels.map((lb, idx) =>
            lb.tex ? (
              <LaTeX
                key={`lbl-${idx}`}
                at={[lb.x, lb.y]}
                tex={lb.text}
                color={safeColor(lb.color, idx)}
              />
            ) : (
              <Text key={`lbl-${idx}`} x={lb.x} y={lb.y} size={13} color={safeColor(lb.color, idx)}>
                {lb.text}
              </Text>
            )
          )}
        </Mafs>
      </div>
    </div>
  );
}

export const MathCanvas = defineComponent({
  name: 'MathCanvas',
  props: MathCanvasSchema,
  description:
    'Interactive Mafs 2D STEM/Calculus/Linear-Algebra/Physics coordinate canvas. Supports multi-curve plots y=f(x) & parametric (x(t),y(t)), live $variable binding via vars:{...}, draggable points (with snapToCurve + live tangent line & slope), Riemann sum rectangles, vectors, circles/polygons, polar/trig π grids, and pan/zoom.',
  component: ({ props }) => <MathCanvasInner {...props} />,
});
