/**
 * The "קו חיים" / Lifeline lifebuoy mark (OQ-090): same geometry as the app icon
 * (scripts/generate-icons.mjs) — a ring of four rescue-orange and four white segments.
 * Colors come from tokens so the mark follows the theme.
 */
const RADIUS = 150;
const WIDTH = 100;
const SEGMENT = ((2 * Math.PI * RADIUS) / 8).toFixed(2);

const GAP_ANGLES = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => 22.5 + k * 45);

export function LifebuoyMark({
  size = 56,
  label,
  className,
}: {
  size?: number;
  label?: string;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 512 512"
      width={size}
      height={size}
      className={className}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? 'img' : undefined}
    >
      <circle
        cx="256"
        cy="256"
        r={RADIUS}
        fill="none"
        stroke="var(--color-text)"
        strokeWidth={WIDTH}
      />
      <circle
        cx="256"
        cy="256"
        r={RADIUS}
        fill="none"
        stroke="var(--color-brand)"
        strokeWidth={WIDTH}
        strokeDasharray={`${SEGMENT} ${SEGMENT}`}
        transform="rotate(-22.5 256 256)"
      />
      {GAP_ANGLES.map((angle) => (
        <line
          key={angle}
          x1="256"
          y1={256 - (RADIUS - WIDTH / 2 - 4)}
          x2="256"
          y2={256 - (RADIUS + WIDTH / 2 + 4)}
          stroke="var(--color-bg)"
          strokeWidth="7"
          transform={`rotate(${angle} 256 256)`}
        />
      ))}
    </svg>
  );
}
