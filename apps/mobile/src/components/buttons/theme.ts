export type ButtonRole = 'primary' | 'warm' | 'secondary' | 'ghost' | 'danger';

// Japanese minimalist hand-drawn storybook game palette.
export const buttonTheme = {
  primary: {
    normal: '#6E9877',
    hover: '#7BA684',
    pressed: '#5D8566',
    label: '#FFFDF8',
    border: '#4E7056',
    depth: '#46664D',
  },
  warm: {
    normal: '#E5987B',
    hover: '#EEAA8E',
    pressed: '#D48568',
    label: '#4B301F',
    border: '#B56E52',
    depth: '#A86247',
  },
  secondary: {
    normal: '#FBF6EC',
    hover: '#FFFDF8',
    pressed: '#EFE6D5',
    label: '#4B301F',
    border: '#B8A68E',
    depth: '#CFC0AA',
  },
  ghost: {
    normal: '#F2ECE1',
    hover: '#F7F2E8',
    pressed: '#E5DDD0',
    label: '#536B46',
    border: '#D5C8B4',
    depth: '#C9BBA5',
  },
  danger: {
    normal: '#D96B66',
    hover: '#E27A75',
    pressed: '#C25A55',
    label: '#FFFDF8',
    border: '#9E4440',
    depth: '#8F3B37',
  },
  disabled: {
    surface: '#E4E2D8',
    label: '#8C8273',
    border: '#C9C2B4',
  },
  focus: {
    inner: '#FFFDF8',
    outer: '#536B46',
  },
} as const;

export const buttonShape = { borderRadius: 16, borderWidth: 1.5 } as const;

export function motionGeometry(width: number, role: ButtonRole) {
  const w = Math.max(1, width);
  const quiet = role === 'danger' || role === 'ghost';
  const hoverScale = quiet ? 1 + Math.min(0.015, 3 / w) : 1 + Math.min(0.04, 5 / w);
  const hoverAngle = quiet ? 0 : Math.min(1.79, (Math.asin(Math.min(1, 3 / w)) * 180) / Math.PI);
  // Tactile game press: genuinely compresses down and straightens to 0deg.
  const pressedScale = Math.max(0.955, 1 - Math.min(0.045, 6 / w));
  const pressedAngle = 0;
  return {
    hoverScale,
    hoverAngle,
    pressedScale,
    pressedAngle,
  };
}

export const motionTiming = {
  tactile: { hover: 120, press: 65, release: 165, cancel: 105, rebound: 1.18 },
  quiet: { hover: 105, press: 65, release: 125, cancel: 95, rebound: 0 },
} as const;

export const releaseCurve = (k: number) => (t: number) => 1 + (k + 1) * (t - 1) ** 3 + k * (t - 1) ** 2;
