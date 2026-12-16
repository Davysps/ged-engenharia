import { Toaster as SonnerToaster } from 'sonner';
import { useTheme } from '../contexts/ThemeContext';

export function Toaster() {
  const { theme } = useTheme();
  return (
    <SonnerToaster
      theme={theme}
      position="top-right"
      richColors
      closeButton
      toastOptions={{
        classNames: {
          toast: 'rounded-xl border border-line bg-surface text-ink shadow-[var(--shadow-pop)]',
          description: 'text-muted',
        },
      }}
    />
  );
}
