import { ChevronDown } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from './utils';

/** Select nativo estilizado (acessível e compatível com formulários). */
export function Select({ className, children, ...props }: ComponentProps<'select'>) {
  return (
    <div className="relative">
      <select
        className={cn(
          'flex h-10 w-full appearance-none rounded-lg border border-line bg-surface px-3 pr-9 text-sm text-ink shadow-sm transition-colors focus-visible:border-petrol-500 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-60',
          className
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted"
      />
    </div>
  );
}
