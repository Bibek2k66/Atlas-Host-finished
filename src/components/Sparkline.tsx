import React, { useId } from 'react';

interface SparklineProps {
  data: number[];
  max?: number;
  stroke?: string;
  fill?: string;
  height?: number;
}

export function Sparkline({
  data,
  max = 100,
  stroke = '#3B82F6',
  fill = 'rgba(59, 130, 246, 0.16)',
  height = 36,
}: SparklineProps) {
  const gradId = useId();
  const width = 180;
  const values = data.length >= 2 ? data : [data[0] ?? 0, data[0] ?? 0];
  const safeMax = Math.max(1, max);

  const points = values.map((val, idx) => {
    const x = (idx / (values.length - 1)) * width;
    const clamped = Math.max(0, Math.min(safeMax, val));
    const y = height - (clamped / safeMax) * (height - 4) - 2;
    return { x, y };
  });

  const linePath = points
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${width} ${height} L 0 ${height} Z`;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="w-full overflow-visible"
      style={{ height }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={fill} stopOpacity="1" />
          <stop offset="100%" stopColor={fill} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradId})`} />
      <path
        d={linePath}
        fill="none"
        stroke={stroke}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
