import React, { useState } from 'react';
import { motion } from 'framer-motion';

const prefersReducedMotion = typeof window !== 'undefined'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const barTransition = prefersReducedMotion
  ? { duration: 0.15 }
  : { type: 'spring', stiffness: 280, damping: 28, mass: 0.8 };

export function RevenueTrendChart({ data = [] }) {
  const [hoverIdx, setHoverIdx] = useState(null);
  if (!data.length) return null;

  const width = 640;
  const height = 220;
  const padX = 36;
  const padTop = 20;
  const padBottom = 32;
  const plotW = width - padX * 2;
  const plotH = height - padTop - padBottom;

  const maxVal = Math.max(...data.flatMap((d) => [d.released, d.secured]), 1000);
  const yMax = Math.ceil(maxVal / 1000) * 1000;

  const getX = (i) => padX + (i / Math.max(data.length - 1, 1)) * plotW;
  const getY = (val) => padTop + plotH - (val / yMax) * plotH;

  const makePath = (key) =>
    data
      .map((d, i) => `${i === 0 ? 'M' : 'L'} ${getX(i).toFixed(1)} ${getY(d[key]).toFixed(1)}`)
      .join(' ');

  const releasedPath = makePath('released');
  const securedPath = makePath('secured');
  const releasedArea = `${releasedPath} L ${getX(data.length - 1).toFixed(1)} ${padTop + plotH} L ${getX(0).toFixed(1)} ${padTop + plotH} Z`;

  const gridSteps = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div className="relative w-full">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4 text-xs text-slate-300">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
            Released to freelancer
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-sky-400" />
            Escrow funding inflow
          </span>
        </div>
        {hoverIdx !== null && data[hoverIdx] && (
          <div className="flex items-center gap-3 rounded-lg border border-slate-700/70 bg-obsidian-900 px-2.5 py-1 font-mono text-xs tabular-nums">
            <span className="text-slate-400">{data[hoverIdx].label}</span>
            <span className="text-emerald-400">
              Released: ${data[hoverIdx].released.toLocaleString()}
            </span>
            <span className="text-sky-400">
              Funded: ${data[hoverIdx].secured.toLocaleString()}
            </span>
          </div>
        )}
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} className="w-full overflow-visible">
        <defs>
          <linearGradient id="releasedGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10B981" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#10B981" stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {gridSteps.map((step) => {
          const y = padTop + plotH * (1 - step);
          const val = Math.round(yMax * step);
          return (
            <g key={step}>
              <line
                x1={padX}
                y1={y}
                x2={width - padX}
                y2={y}
                stroke="rgba(148, 163, 184, 0.12)"
                strokeDasharray="3 4"
              />
              <text
                x={padX - 8}
                y={y + 4}
                textAnchor="end"
                className="fill-slate-500 font-mono text-[10px]"
              >
                ${(val / 1000).toFixed(1)}k
              </text>
            </g>
          );
        })}

        <path d={releasedArea} fill="url(#releasedGrad)" />
        <path
          d={securedPath}
          fill="none"
          stroke="#38BDF8"
          strokeWidth="2.2"
          strokeDasharray="5 4"
          strokeLinecap="round"
        />
        <path
          d={releasedPath}
          fill="none"
          stroke="#10B981"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {data.map((d, i) => {
          const x = getX(i);
          const yRel = getY(d.released);
          const ySec = getY(d.secured);
          const isHovered = hoverIdx === i;
          return (
            <g
              key={d.label}
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
              className="cursor-pointer"
            >
              {isHovered && (
                <line
                  x1={x}
                  y1={padTop}
                  x2={x}
                  y2={padTop + plotH}
                  stroke="rgba(255,255,255,0.18)"
                />
              )}
              <circle cx={x} cy={ySec} r={isHovered ? 5 : 3.5} fill="#38BDF8" />
              <circle
                cx={x}
                cy={yRel}
                r={isHovered ? 5.5 : 4}
                fill="#10B981"
                stroke="#060911"
                strokeWidth="2"
              />
              <text
                x={x}
                y={height - 8}
                textAnchor="middle"
                className="fill-slate-400 font-mono text-[11px]"
              >
                {d.label}
              </text>
              <rect
                x={x - plotW / (data.length * 2)}
                y={padTop}
                width={plotW / data.length}
                height={plotH + 20}
                fill="transparent"
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function MilestoneProgressBar({ milestones = [] }) {
  if (!milestones.length) return null;
  const total = milestones.reduce((acc, m) => acc + Number(BigInt(m.amount)), 0);
  if (total === 0) return null;

  const colorFor = (status) => {
    if (status === 'RELEASED') return 'bg-emerald-500';
    if (status === 'SUBMITTED' || status === 'APPROVED') return 'bg-amber-400';
    if (status === 'DISPUTED') return 'bg-rose-500';
    if (status === 'IN_PROGRESS') return 'bg-sky-400';
    return 'bg-slate-700';
  };

  return (
    <div className="space-y-2">
      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-obsidian-950 p-0.5 border border-slate-800">
        {milestones.map((m) => {
          const pct = (Number(BigInt(m.amount)) / total) * 100;
          return (
            <motion.div
              key={m.id}
              style={{ width: 0 }}
              animate={{ width: `${pct}%` }}
              transition={barTransition}
              title={`${m.title}: ${m.status}`}
              className={`${colorFor(m.status)} h-full first:rounded-l-full last:rounded-r-full border-r border-obsidian-950 last:border-r-0`}
            />
          );
        })}
      </div>
    </div>
  );
}
