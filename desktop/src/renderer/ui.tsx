import * as stylex from '@stylexjs/stylex';
import type { ComponentProps, ReactNode } from 'react';

import { color } from './tokens.stylex';

const FOCUS = {
  outline: { default: 'none', ':focus-visible': `2px solid ${color.mark}` },
  outlineOffset: '1px',
} as const;

const styles = stylex.create({
  button: {
    ...FOCUS,
    alignItems: 'center',
    backgroundColor: color.control,
    borderColor: { default: color.lineStrong, ':hover': color.dim },
    borderRadius: '7px',
    borderStyle: 'solid',
    borderWidth: '1px',
    display: 'inline-flex',
    flexShrink: 0,
    fontWeight: 500,
    height: '28px',
    justifyContent: 'center',
    opacity: { default: 1, ':disabled': 0.5 },
    paddingInline: '12px',
    whiteSpace: 'nowrap',
  },
  primary: {
    backgroundColor: color.accent,
    borderColor: 'transparent',
    color: color.onAccent,
    fontWeight: 600,
  },
  link: {
    ...FOCUS,
    backgroundColor: 'transparent',
    borderRadius: '3px',
    borderWidth: 0,
    color: color.accent,
    fontWeight: 500,
    opacity: { default: 1, ':disabled': 0.5 },
    textAlign: 'start',
    textDecoration: { default: 'none', ':hover': 'underline' },
  },
  select: {
    ...FOCUS,
    backgroundColor: color.control,
    borderColor: { default: color.lineStrong, ':hover': color.dim },
    borderRadius: '7px',
    borderStyle: 'solid',
    borderWidth: '1px',
    height: '28px',
    maxWidth: '220px',
    paddingInline: '6px',
  },
  small: { fontSize: '12px', height: '24px', width: '100%' },
  input: {
    ...FOCUS,
    backgroundColor: color.control,
    borderColor: color.lineStrong,
    borderRadius: '7px',
    borderStyle: 'solid',
    borderWidth: '1px',
    height: '30px',
    paddingInline: '8px',
    userSelect: 'text',
  },
  wide: { width: '100%' },
  area: { height: '88px', paddingBlock: '6px', resize: 'vertical' },
  check: {
    ...FOCUS,
    accentColor: color.accent,
    flexShrink: 0,
    height: '15px',
    width: '15px',
  },
  notice: {
    alignItems: 'center',
    backgroundColor: color.wash,
    borderBottomColor: color.line,
    borderBottomStyle: 'solid',
    borderBottomWidth: '1px',
    columnGap: '12px',
    display: 'flex',
    flexShrink: 0,
    paddingBlock: '8px',
    paddingInline: '16px',
  },
  warn: { backgroundColor: color.warnWash, color: color.warn },
  grow: { flexGrow: 1, minWidth: 0 },
  hidden: {
    clipPath: 'inset(50%)',
    height: '1px',
    overflow: 'hidden',
    position: 'absolute',
    whiteSpace: 'nowrap',
    width: '1px',
  },
});

type Css<T extends 'button' | 'select' | 'input' | 'textarea'> = Omit<
  ComponentProps<T>,
  'className' | 'style'
>;

export const Button = ({
  primary = false,
  ...props
}: Css<'button'> & { primary?: boolean }) => (
  <button
    type="button"
    {...props}
    {...stylex.props(styles.button, primary && styles.primary)}
  />
);

export const Link = (props: Css<'button'>) => (
  <button type="button" {...props} {...stylex.props(styles.link)} />
);

export const Select = ({
  small = false,
  ...props
}: Css<'select'> & { small?: boolean }) => (
  <select {...props} {...stylex.props(styles.select, small && styles.small)} />
);

export const Input = ({
  wide = false,
  ...props
}: Css<'input'> & { wide?: boolean }) => (
  <input {...props} {...stylex.props(styles.input, wide && styles.wide)} />
);

export const TextArea = (props: Css<'textarea'>) => (
  <textarea {...props} {...stylex.props(styles.input, styles.area)} />
);

export const Check = (props: Css<'input'>) => (
  <input type="checkbox" {...props} {...stylex.props(styles.check)} />
);

/** A line across the window that says something and may offer an answer */
export const Notice = ({
  warn = false,
  children,
  actions,
}: {
  warn?: boolean;
  children: ReactNode;
  actions?: ReactNode;
}) => (
  <div role="status" {...stylex.props(styles.notice, warn && styles.warn)}>
    <div {...stylex.props(styles.grow)}>{children}</div>
    {actions}
  </div>
);

export const HiddenLabel = ({ children }: { children: ReactNode }) => (
  <span {...stylex.props(styles.hidden)}>{children}</span>
);
