import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Loader2, Mail, MailCheck } from 'lucide-react';
import { AuthShell } from '../components/AuthShell';
import { authService } from '../services/auth.service';
import { getApiErrorMessage } from '../../../lib/errors';

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      await authService.requestPasswordReset(email.trim());
      setSent(true);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Não foi possível enviar as instruções. Tente novamente.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="Esqueci minha senha"
      subtitle="Informe seu e-mail para receber o link de redefinição"
      footer={
        <Link to="/login" className="inline-flex items-center gap-1 text-blue-600 hover:underline">
          <ArrowLeft className="w-4 h-4" />
          Voltar para o login
        </Link>
      }
    >
      {sent ? (
        <div className="space-y-4">
          <div className="flex flex-col items-center gap-3 p-5 bg-green-50 border border-green-100 rounded-lg text-center">
            <MailCheck className="w-8 h-8 text-green-600" />
            <p className="text-sm text-green-800">
              Se o e-mail <strong>{email}</strong> estiver cadastrado, enviaremos as instruções de
              redefinição. O link expira em 60 minutos.
            </p>
          </div>
          <p className="text-xs text-gray-500 text-center">
            Não recebeu? Verifique a caixa de spam ou solicite novamente em alguns minutos.
          </p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-5">
          {error && (
            <div className="p-3 bg-red-50 text-red-600 text-sm rounded-lg border border-red-100 text-center">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="forgot-email" className="block text-sm font-medium text-gray-700 mb-1">
              E-mail
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <Mail className="h-5 w-5 text-gray-400" />
              </div>
              <input
                id="forgot-email"
                type="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="block w-full pl-10 pr-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-600 focus:border-transparent outline-none transition-all"
                placeholder="voce@empresa.com"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full flex justify-center items-center py-2.5 px-4 rounded-lg shadow-sm text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-70 transition-all"
          >
            {isSubmitting ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Enviar instruções'}
          </button>
        </form>
      )}
    </AuthShell>
  );
}
