import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Loader2, Lock } from 'lucide-react';
import { AuthShell } from '../components/AuthShell';
import { authService } from '../services/auth.service';
import { getApiErrorMessage } from '../../../lib/errors';

const MIN_PASSWORD_LENGTH = 12;

export function ResetPasswordPage() {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();

  const [novaSenha, setNovaSenha] = useState('');
  const [confirmacao, setConfirmacao] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);

    if (!token) {
      setError('Link de redefinição inválido. Solicite um novo.');
      return;
    }
    if (novaSenha.length < MIN_PASSWORD_LENGTH) {
      setError(`A nova senha deve ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`);
      return;
    }
    if (novaSenha !== confirmacao) {
      setError('As senhas não conferem.');
      return;
    }

    setIsSubmitting(true);
    try {
      await authService.resetPassword(token, novaSenha);
      setDone(true);
    } catch (err) {
      setError(
        getApiErrorMessage(err, 'Não foi possível redefinir a senha. O link pode ter expirado.')
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="Definir nova senha"
      subtitle="Escolha uma senha forte com pelo menos 12 caracteres"
      footer={
        <Link to="/login" className="inline-flex items-center gap-1 text-blue-600 hover:underline">
          <ArrowLeft className="w-4 h-4" />
          Voltar para o login
        </Link>
      }
    >
      {done ? (
        <div className="space-y-5">
          <div className="flex flex-col items-center gap-3 p-5 bg-green-50 border border-green-100 rounded-lg text-center">
            <CheckCircle2 className="w-8 h-8 text-green-600" />
            <p className="text-sm text-green-800">
              Senha redefinida com sucesso. Por segurança, todas as sessões anteriores foram
              encerradas.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/login', { replace: true })}
            className="w-full py-2.5 px-4 rounded-lg text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 transition-all"
          >
            Ir para o login
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-5">
          {error && (
            <div className="p-3 bg-red-50 text-red-600 text-sm rounded-lg border border-red-100 text-center">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="reset-senha" className="block text-sm font-medium text-gray-700 mb-1">
              Nova senha
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <Lock className="h-5 w-5 text-gray-400" />
              </div>
              <input
                id="reset-senha"
                type="password"
                required
                minLength={MIN_PASSWORD_LENGTH}
                autoComplete="new-password"
                value={novaSenha}
                onChange={(event) => setNovaSenha(event.target.value)}
                className="block w-full pl-10 pr-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-600 focus:border-transparent outline-none transition-all"
                placeholder="••••••••••••"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="reset-confirmacao"
              className="block text-sm font-medium text-gray-700 mb-1"
            >
              Confirmar nova senha
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <Lock className="h-5 w-5 text-gray-400" />
              </div>
              <input
                id="reset-confirmacao"
                type="password"
                required
                minLength={MIN_PASSWORD_LENGTH}
                autoComplete="new-password"
                value={confirmacao}
                onChange={(event) => setConfirmacao(event.target.value)}
                className="block w-full pl-10 pr-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-600 focus:border-transparent outline-none transition-all"
                placeholder="••••••••••••"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full flex justify-center items-center py-2.5 px-4 rounded-lg shadow-sm text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-70 transition-all"
          >
            {isSubmitting ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Redefinir senha'}
          </button>
        </form>
      )}
    </AuthShell>
  );
}
