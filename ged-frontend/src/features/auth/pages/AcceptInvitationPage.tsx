import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Building2, CheckCircle2, Loader2, Lock, User } from 'lucide-react';
import { AuthShell } from '../components/AuthShell';
import { authService, type InvitationPreview } from '../services/auth.service';
import { useAuth } from '../../../contexts/AuthContext';
import { getApiErrorMessage } from '../../../lib/errors';

const MIN_PASSWORD_LENGTH = 12;

export function AcceptInvitationPage() {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const { login } = useAuth();

  const [preview, setPreview] = useState<InvitationPreview | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [nome, setNome] = useState('');
  const [senha, setSenha] = useState('');
  const [confirmacao, setConfirmacao] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);

  useEffect(() => {
    if (!token) return;

    let active = true;
    authService
      .previewInvitation(token)
      .then((data) => {
        if (active) setPreview(data);
      })
      .catch((err: unknown) => {
        if (active) {
          setLoadError(
            getApiErrorMessage(err, 'Convite não encontrado ou já processado. Solicite um novo.')
          );
        }
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);

    if (!token || !preview) return;

    if (nome.trim().length < 2) {
      setFormError('Informe seu nome completo.');
      return;
    }
    if (senha.length < MIN_PASSWORD_LENGTH) {
      setFormError(`A senha deve ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`);
      return;
    }
    if (senha !== confirmacao) {
      setFormError('As senhas não conferem.');
      return;
    }

    setIsSubmitting(true);
    try {
      await authService.acceptInvitation(token, { nome: nome.trim(), senha });
      setAccepted(true);

      // Entra automaticamente após aceitar o convite; se falhar, o usuário
      // ainda pode fazer login manualmente com a senha recém-definida.
      try {
        await login(preview.email, senha);
        navigate('/dashboard', { replace: true });
      } catch {
        // Mantém a tela de sucesso com o link para o login.
      }
    } catch (err) {
      setFormError(getApiErrorMessage(err, 'Não foi possível aceitar o convite.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!token) {
    return (
      <AuthShell
        title="Convite indisponível"
        footer={
          <Link to="/login" className="text-blue-600 hover:underline">
            Ir para o login
          </Link>
        }
      >
        <div className="p-4 bg-red-50 border border-red-100 rounded-lg text-sm text-red-700 text-center">
          Link de convite inválido. Solicite um novo convite ao administrador da consultoria.
        </div>
      </AuthShell>
    );
  }

  if (isLoading) {
    return (
      <AuthShell title="Convite do portal do cliente">
        <p className="text-center text-gray-500 animate-pulse">Validando convite...</p>
      </AuthShell>
    );
  }

  if (loadError || !preview) {
    return (
      <AuthShell
        title="Convite indisponível"
        footer={
          <Link to="/login" className="text-blue-600 hover:underline">
            Ir para o login
          </Link>
        }
      >
        <div className="p-4 bg-red-50 border border-red-100 rounded-lg text-sm text-red-700 text-center">
          {loadError ?? 'Convite não encontrado.'}
        </div>
      </AuthShell>
    );
  }

  if (preview.status !== 'PENDING') {
    return (
      <AuthShell
        title="Convite já utilizado"
        footer={
          <Link to="/login" className="text-blue-600 hover:underline">
            Ir para o login
          </Link>
        }
      >
        <div className="p-4 bg-amber-50 border border-amber-100 rounded-lg text-sm text-amber-800 text-center">
          Este convite não está mais disponível (status: {preview.status.toLowerCase()}). Solicite
          um novo convite ao administrador da consultoria.
        </div>
      </AuthShell>
    );
  }

  if (accepted) {
    return (
      <AuthShell title="Convite aceito">
        <div className="space-y-4">
          <div className="flex flex-col items-center gap-3 p-5 bg-green-50 border border-green-100 rounded-lg text-center">
            <CheckCircle2 className="w-8 h-8 text-green-600" />
            <p className="text-sm text-green-800">
              Você agora faz parte do portal do cliente <strong>{preview.client.nome}</strong>.
            </p>
          </div>
          <Link
            to="/login"
            className="block w-full text-center py-2.5 px-4 rounded-lg text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 transition-all"
          >
            Entrar no portal
          </Link>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title={`Convite — ${preview.client.nome}`}
      subtitle={`${preview.organization.nome} convidou você para o portal do cliente`}
    >
      <div className="mb-5 p-3 bg-blue-50 border border-blue-100 rounded-lg text-sm text-blue-800">
        <p className="flex items-center gap-2">
          <Building2 className="w-4 h-4" />
          <span>
            Convite para <strong>{preview.email}</strong>
          </span>
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        {formError && (
          <div className="p-3 bg-red-50 text-red-600 text-sm rounded-lg border border-red-100 text-center">
            {formError}
          </div>
        )}

        <div>
          <label htmlFor="invite-nome" className="block text-sm font-medium text-gray-700 mb-1">
            Seu nome
          </label>
          <div className="relative">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
              <User className="h-5 w-5 text-gray-400" />
            </div>
            <input
              id="invite-nome"
              required
              minLength={2}
              value={nome}
              onChange={(event) => setNome(event.target.value)}
              className="block w-full pl-10 pr-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-600 focus:border-transparent outline-none transition-all"
              placeholder="Nome completo"
            />
          </div>
        </div>

        <div>
          <label htmlFor="invite-senha" className="block text-sm font-medium text-gray-700 mb-1">
            Senha
          </label>
          <div className="relative">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
              <Lock className="h-5 w-5 text-gray-400" />
            </div>
            <input
              id="invite-senha"
              type="password"
              required
              minLength={MIN_PASSWORD_LENGTH}
              autoComplete="new-password"
              value={senha}
              onChange={(event) => setSenha(event.target.value)}
              className="block w-full pl-10 pr-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-600 focus:border-transparent outline-none transition-all"
              placeholder="Mínimo de 12 caracteres"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="invite-confirmacao"
            className="block text-sm font-medium text-gray-700 mb-1"
          >
            Confirmar senha
          </label>
          <div className="relative">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
              <Lock className="h-5 w-5 text-gray-400" />
            </div>
            <input
              id="invite-confirmacao"
              type="password"
              required
              minLength={MIN_PASSWORD_LENGTH}
              autoComplete="new-password"
              value={confirmacao}
              onChange={(event) => setConfirmacao(event.target.value)}
              className="block w-full pl-10 pr-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-600 focus:border-transparent outline-none transition-all"
              placeholder="Repita a senha"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full flex justify-center items-center py-2.5 px-4 rounded-lg shadow-sm text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-70 transition-all"
        >
          {isSubmitting ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Aceitar convite e entrar'}
        </button>

        <p className="text-xs text-gray-500 text-center">
          O link expira em {new Date(preview.expiresAt).toLocaleDateString('pt-BR')}.
        </p>
      </form>
    </AuthShell>
  );
}
