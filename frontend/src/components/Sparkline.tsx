interface Props {
  values: Array<number | null>;
  color: string;
  width?: number;
  height?: number;
}

export function Sparkline({ values, color, width = 70, height = 26 }: Props) {
  const numbers = values.filter((value): value is number => typeof value === "number");
  if (numbers.length < 2) {
    return (
      <svg width={width} height={height} className="sparkline" aria-hidden="true">
        <line x1="0" y1={height - 1} x2={width} y2={height - 1} stroke="#E9E6DE" />
      </svg>
    );
  }
  const min = Math.min(...numbers);
  const max = Math.max(...numbers);
  const span = max - min || 1;
  const step = width / Math.max(1, numbers.length - 1);
  const points = numbers.map((value, index) => {
    const x = index * step;
    const y = height - 3 - ((value - min) / span) * (height - 6);
    return [x, y] as const;
  });
  const path = points
    .map(([x, y], index) => `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(" ");
  const last = points[points.length - 1];
  return (
    <svg width={width} height={height} className="sparkline" aria-hidden="true">
      <path d={path} fill="none" stroke={color} strokeWidth="1.7" strokeLinecap="round" />
      <circle cx={last[0]} cy={last[1]} r="2.2" fill={color} />
    </svg>
  );
}
