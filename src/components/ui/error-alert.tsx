import type { ReactNode } from 'react';
import { AlertCircle } from 'lucide-react';
import { cn } from '@/lib/utils/cn';

export function ErrorAlert({
  id,
  title,
  message,
  badge,
  className,
}: {
  id?: string;
  title?: string;
  message: string;
  badge?: ReactNode;
  className?: string;
}) {
  return (
    <div
      id={id}
      role="alert"
      aria-live="polite"
      className={cn(
        'rounded-lg border border-rose-500/40 bg-rose-950/50 p-3 text-xs text-rose-200',
        className,
      )}
    >
      <div className="flex items-start gap-2">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" aria-hidden="true" />
        <div className="space-y-1">
          {title && (
            <div className="flex flex-wrap items-center gap-2 font-semibold text-rose-100">
              <span>{title}</span>
              {badge}
            </div>
          )}
          <p>{message}</p>
        </div>
      </div>
    </div>
  );
}
