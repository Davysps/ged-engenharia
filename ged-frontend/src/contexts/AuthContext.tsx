import { createContext, useContext, useState } from 'react';
import type { ReactNode } from 'react';
import { api } from '../lib/axios';

// Tipagem baseada no retorno do auth.controller.ts
interface User {
  id: number;
  nome: string;
  email: string;
  role: string;
  // PATCH 10.2: Identifica ator externo (Cliente) para a Análise pós-emissão
  isClient?: boolean;
}

interface AuthContextData {
  user: User | null;
  isAuthenticated: boolean;
  login: (email: string, senha: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextData>({} as AuthContextData);

function readStoredUser(): User | null {
  try {
    const storedUser = localStorage.getItem('@GED:user');
    const storedToken = localStorage.getItem('@GED:token');
    if (!storedUser || !storedToken) return null;
    return JSON.parse(storedUser) as User;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  // Inicialização preguiçosa: evita setState síncrono dentro de useEffect.
  const [user, setUser] = useState<User | null>(readStoredUser);

  const login = async (email: string, senha: string) => {
    const response = await api.post('/auth/login', { email, senha });

    const { token, user: loggedUser } = response.data;

    localStorage.setItem('@GED:token', token);
    localStorage.setItem('@GED:user', JSON.stringify(loggedUser));

    setUser(loggedUser);
  };

  const logout = () => {
    localStorage.removeItem('@GED:token');
    localStorage.removeItem('@GED:user');
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, isAuthenticated: !!user, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

// Hook customizado para facilitar o uso nos componentes
// eslint-disable-next-line react-refresh/only-export-components -- hook do contexto co-locado ao provider
export function useAuth() {
  return useContext(AuthContext);
}
