import * as stylex from '@stylexjs/stylex';

const DARK = '@media (prefers-color-scheme: dark)';

export const color = stylex.defineVars({
  bg: { default: '#ffffff', [DARK]: '#1a1c20' },
  bar: { default: '#fafafa', [DARK]: '#1f2226' },
  line: { default: '#e3e5e8', [DARK]: '#30343a' },
  lineStrong: { default: '#cfd3d8', [DARK]: '#444a52' },
  ink: { default: '#1b1e22', [DARK]: '#e8eaed' },
  mid: { default: '#555c65', [DARK]: '#b3b9c1' },
  dim: { default: '#6a717a', [DARK]: '#98a0a9' },
  accent: { default: '#0a6470', [DARK]: '#6fd0dc' },
  mark: { default: '#0b7a86', [DARK]: '#4fb3c0' },
  wash: { default: '#e6f1f2', [DARK]: '#1f3438' },
  onAccent: { default: '#ffffff', [DARK]: '#0f1214' },
  warn: { default: '#8a5200', [DARK]: '#f1b765' },
  warnWash: { default: '#fdf5e6', [DARK]: '#332a1c' },
  control: { default: '#ffffff', [DARK]: '#2c3036' },
});
