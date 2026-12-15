import type { ReactNode } from 'react';
import { brand } from '../../../lib/brand';

interface AuthShellProps {
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
}

/** Moldura visual compartilhada pelas telas públicas de autenticação. */
export function AuthShell({ title, subtitle, children, footer }: AuthShellProps) {
  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md p-8 bg-white rounded-xl shadow-lg border border-gray-100">
        <div className="flex flex-col items-center mb-6">
          <div className="p-3 bg-blue-600 rounded-lg mb-4">
            <span className="text-white font-bold text-lg leading-none">{brand.productLead.charAt(0)}</span>
          </div>
          <h2 className="text-2xl font-bold text-gray-800 text-center">{title}</h2>
          {subtitle && <p className="text-gray-500 text-sm mt-1 text-center">{subtitle}</p>}
          <p className="text-[11px] font-semibold uppercase tracking-widest text-gray-400 mt-2">
            {brand.company}
          </p>
        </div>

        {children}

        {footer && <div className="mt-6 text-center text-sm text-gray-500">{footer}</div>}
      </div>
    </div>
  );
}
