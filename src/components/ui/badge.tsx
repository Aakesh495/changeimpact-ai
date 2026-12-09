import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils/cn';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: 'neutral' | 'info' | 'success' | 'warning' | 'danger';
}

const TONE_CLASSES: Record<NonNullable<BadgeProps['tone']>, string> = {
  neutral: 'border-slate-700 bg-slate-800/90 text-slate-200',
  info: 'border-cyan-500/40 bg-cyan-950/60 text-cyan-200',
  success: 'border-emerald-500/40 bg-emerald-950/60 text-emerald-200',
  warning: 'border-amber-500/40 bg-amber-950/60 text-amber-200',
  danger: 'border-rose-500/40 bg-rose-950/60 text-rose-200',
};

export function Badge({ tone = 'neutral', className, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium',
        TONE_CLASSES[tone],
        className,
      )}
      {...props}
    />
  );
}
