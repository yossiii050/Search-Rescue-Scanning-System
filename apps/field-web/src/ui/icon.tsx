import type { ComponentType } from 'react';
import type { IconProps } from '@tabler/icons-react';

/** A Tabler icon component (the icon set is wrapped here; screens import icons from `ui`). */
export type IconGlyph = ComponentType<IconProps>;

/**
 * The one icon wrapper (S8-20): consistent size and stroke (craft bar 7). Decorative by default;
 * pass `label` when the icon is the only content of its control.
 */
export function Icon({
  icon: Glyph,
  size = 20,
  label,
  className,
}: {
  icon: IconGlyph;
  size?: number;
  label?: string;
  className?: string;
}) {
  return (
    <Glyph
      size={size}
      stroke={1.9}
      className={className}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? 'img' : undefined}
    />
  );
}
