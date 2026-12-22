import type { ReactNode } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { OrganizationProvider } from './contexts/OrganizationContext';
import { BrandingProvider } from './contexts/BrandingContext';
import { LoginForm } from './features/auth/components/LoginForm';
import { ForgotPasswordPage } from './features/auth/pages/ForgotPasswordPage';
import { ResetPasswordPage } from './features/auth/pages/ResetPasswordPage';
import { AcceptInvitationPage } from './features/auth/pages/AcceptInvitationPage';
import { Dashboard } from './features/contracts/components/Dashboard';
import { ContractLayout } from './features/contracts/components/ContractLayout';
import { DocumentList } from './features/documents/components/DocumentList';
import { DocumentDetail } from './features/documents/components/DocumentDetail';
import { ApprovalDashboard } from './features/documents/components/ApprovalDashboard';
import { TransmittalDashboard } from './features/transmittals/components/TransmittalDashboard';
import { AcknowledgmentPage } from './features/transmittals/pages/AcknowledgmentPage';
import { DashboardOperacional } from './features/dashboard/components/DashboardOperacional';
import { ManagementHome } from './features/audit/pages/ManagementHome';
import { PlanningHome } from './features/planning/pages/PlanningHome';
import { ClientsHome } from './features/clients/pages/ClientsHome';
import { ClientDetail } from './features/clients/pages/ClientDetail';
import { PortalHome } from './features/portal/pages/PortalHome';
import { PortalDocumentPage } from './features/portal/pages/PortalDocumentPage';
import { DocumentTypesPage } from './features/documentTypes/pages/DocumentTypesPage';
import { BrandingSettingsPage } from './features/organization/pages/BrandingSettingsPage';
import { OnboardingPage } from './features/organization/pages/OnboardingPage';
import { VerificationPage } from './features/verification/pages/VerificationPage';

// 1. Nosso "Guarda de Trânsito": Protege rotas que exigem login
function PrivateRoute({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useAuth();
  // CORREÇÃO: Utilização rigorosa do 'replace' para evitar loops de redirecionamento no histórico
  return isAuthenticated ? children : <Navigate to="/login" replace />;
}

// 1.1 Rotas internas da consultoria: o ator externo (portal) nunca entra aqui.
function InternalRoute({ children }: { children: ReactNode }) {
  const { isAuthenticated, user } = useAuth();
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  return user?.isClient ? <Navigate to="/portal" replace /> : <>{children}</>;
}

// 2. Configuração das Rotas
function AppRoutes() {
  const { isAuthenticated, user } = useAuth();
  const homePath = user?.isClient ? '/portal' : '/dashboard';

  return (
    <Routes>
      <Route 
        path="/login" 
        element={
          // CORREÇÃO: O componente Navigate agora usa 'replace' para prevenir a falha de "Maximum update depth"
          isAuthenticated ? <Navigate to={homePath} replace /> : (
            <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
              <LoginForm />
            </div>
          )
        } 
      />
      
      {/* Fase 1B: fluxos públicos de senha e convite do portal do cliente */}
      <Route path="/esqueci-senha" element={<ForgotPasswordPage />} />
      <Route path="/redefinir-senha/:token" element={<ResetPasswordPage />} />
      <Route path="/convite/:token" element={<AcceptInvitationPage />} />
      {/* Fase 4.3: acknowledgment público de GRD por link de uso único (sem login) */}
      <Route path="/grd/confirmar/:token" element={<AcknowledgmentPage />} />
      <Route path="/verificar/:token" element={<VerificationPage />} />

      <Route 
        path="/dashboard" 
        element={
          <PrivateRoute>
            {user?.isClient ? <Navigate to="/portal" replace /> : <Dashboard />}
          </PrivateRoute>
        } 
      />

      {/* Fase 1B: portal do cliente externo (só contratos/clientes vinculados) */}
      <Route
        path="/portal"
        element={
          <PrivateRoute>
            <PortalHome />
          </PrivateRoute>
        }
      />

      {/* Fase 4.4: revisão de documento pelo portal (somente carimbos CLIENTE) */}
      <Route
        path="/portal/documentos/:documentId"
        element={
          <PrivateRoute>
            <PortalDocumentPage />
          </PrivateRoute>
        }
      />

      {/* Fase 6.1: configuração de branding white-label da organização */}
      <Route
        path="/organizacao/branding"
        element={
          <InternalRoute>
            <BrandingSettingsPage />
          </InternalRoute>
        }
      />

      {/* Fase 6.3: onboarding wizard da organização */}
      <Route
        path="/onboarding"
        element={
          <InternalRoute>
            <OnboardingPage />
          </InternalRoute>
        }
      />

      {/* Fase 1A: Carteira de clientes da consultoria */}
      <Route
        path="/clients"
        element={
          <InternalRoute>
            <ClientsHome />
          </InternalRoute>
        }
      />
      <Route
        path="/clients/:clientId"
        element={
          <InternalRoute>
            <ClientDetail />
          </InternalRoute>
        }
      />
      
      {/* ROTA PAE (ÉPICO 2): Área Exclusiva do Contrato */}
      <Route 
        path="/contracts/:contractId" 
        element={
          <InternalRoute>
            <ContractLayout />
          </InternalRoute>
        }
      >
        {/* Dashboard Operacional substitui o placeholder "Em desenvolvimento" */}
        <Route index element={<DashboardOperacional />} />
        
                {/* Rota renderizando a nossa nova tabela de documentos */}
        <Route path="documents" element={<DocumentList />} />

        {/* FASE 3.5: Gestão de Tipos de Documento (número, formato, metadados) */}
        <Route path="document-types" element={<DocumentTypesPage />} />

        {/* ÉPICO 8: Detalhamento aninhado dentro do contrato (atalho de nomes clicáveis) */}
        <Route path="documents/:documentId" element={<DocumentDetail />} />
        
        <Route path="approvals" element={<ApprovalDashboard />} />
        
        {/* INJEÇÃO CIRÚRGICA - ÉPICO 4: Guias de Remessa */}
        <Route path="transmittals" element={<TransmittalDashboard />} />

        {/* ÉPICO 6: Gestão de Usuários e Disciplinas (CRUD + RBAC) */}
        <Route path="management" element={<ManagementHome />} />

        {/* ÉPICO 7: Módulo de Planejamento e Coordenação */}
        <Route path="planning" element={<PlanningHome />} />
      </Route>

      {/* ÉPICO 8: Detalhamento de Documento (Single Source of Truth) */}
      <Route 
        path="/documentos/:id" 
        element={
          <PrivateRoute>
            <DocumentDetail />
          </PrivateRoute>
        } 
      />

      {/* Rota de fallback: Qualquer URL não mapeada cai aqui. CORREÇÃO: replace adicionado. */}
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}

// 3. O Componente App que exportamos
export default function App() {
  return (
    <AuthProvider>
      <OrganizationProvider>
        <Router>
          <BrandingProvider>
            <AppRoutes />
          </BrandingProvider>
        </Router>
      </OrganizationProvider>
    </AuthProvider>
  );
}
