import type { ComponentProps } from 'react';
import { cn } from './utils';

export function Input({ className, type = 'text', ...props }: ComponentProps<'input'>) {
  return (
    <input
      type={type}
      className={cn(
        'flex h-10 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink shadow-sm transition-colors placeholder:text-subtle focus-visible:border-petrol-500 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-60 aria-invalid:border-rose-500',
        className
      )}
      {...props}
    />
  );
}
