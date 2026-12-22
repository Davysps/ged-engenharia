import { Download, Loader2 } from 'lucide-react';
import { useInstallPrompt } from '../../hooks/useInstallPrompt';

export function InstallAppButton() {
  const { isInstallable, isInstalling, install } = useInstallPrompt();

  if (!isInstallable) return null;

  return (
    <button
      type="button"
      onClick={() => void install()}
      disabled={isInstalling}
      className="flex items-center gap-2 px-4 py-2 text-slate-600 hover:bg-slate-100 font-medium rounded-lg transition disabled:opacity-60"
    >
      {isInstalling ? (
        <Loader2 className="w-5 h-5 animate-spin" />
      ) : (
        <Download className="w-5 h-5" />
      )}
      Instalar app
    </button>
  );
}
