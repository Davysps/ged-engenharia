import { cn } from './utils';
import { brand } from '../lib/brand';

export function BrandMark({
  className,
  subtitle,
}: {
  className?: string;
  subtitle?: string;
}) {
  return (
    <div className={cn('flex items-center gap-3', className)}>
      <span
        aria-hidden="true"
        className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-petrol-500 to-signal-500 text-white shadow-sm"
      >
        <svg viewBox="0 0 24 24" fill="none" className="size-5" aria-hidden="true">
          <path
            d="M7 3.75h6.2L17.5 8v12.25H7A1.75 1.75 0 0 1 5.25 18.5V5.5A1.75 1.75 0 0 1 7 3.75Z"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinejoin="round"
          />
          <path d="M13 4v4.25h4.25" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
          <path d="M8.5 12.25h6M8.5 15.5h4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      </span>
      <span className="min-w-0 leading-tight">
        <span className="block text-base font-extrabold tracking-tight text-ink">
          {brand.productLead} <span className="text-signal-600 dark:text-signal-400">{brand.productTail}</span>
        </span>
        {subtitle && (
          <span className="block truncate text-[11px] font-medium text-muted">{subtitle}</span>
        )}
      </span>
    </div>
  );
}
