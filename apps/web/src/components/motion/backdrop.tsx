'use client';

import { motion, useReducedMotion } from 'framer-motion';

/** Slow, blurred colour behind everything. It drifts a few pixels so the glass has something to refract. */
const ORBS = [
  {
    color: '#bdf2cf',
    size: 520,
    style: { left: '-6%', top: '-10%' },
    opacity: 0.8,
    dx: 24,
    dy: 18,
    t: 26,
  },
  {
    color: '#ffd3b8',
    size: 520,
    style: { right: '-5%', top: '8%' },
    opacity: 0.75,
    dx: -22,
    dy: 20,
    t: 30,
  },
  {
    color: '#d8d3ff',
    size: 620,
    style: { left: '36%', bottom: '-30%' },
    opacity: 0.85,
    dx: 18,
    dy: -22,
    t: 34,
  },
  {
    color: '#ffd1e6',
    size: 320,
    style: { right: '24%', bottom: '8%' },
    opacity: 0.7,
    dx: -16,
    dy: -14,
    t: 28,
  },
];

export function Backdrop() {
  const reduce = useReducedMotion();
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      {ORBS.map((o) => (
        <motion.div
          key={o.color}
          className="absolute rounded-full blur-[90px]"
          style={{
            width: o.size,
            height: o.size,
            background: o.color,
            opacity: o.opacity,
            ...o.style,
          }}
          animate={reduce ? undefined : { x: [0, o.dx, 0], y: [0, o.dy, 0] }}
          transition={{ duration: o.t, repeat: Infinity, ease: 'easeInOut' }}
        />
      ))}
    </div>
  );
}
