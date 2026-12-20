import { useEffect, useState } from 'react';
import { FileType, Pencil, Plus, Trash2 } from 'lucide-react';
import { useContract } from '../../../contexts/ContractContext';
import { useDocumentTypes } from '../hooks/useDocumentTypes';
import { previewNumberingPattern } from '../lib/numberingPattern';
import { DOCUMENT_FORMAT_LABELS } from '../types/documentType.types';
import type { DocumentType, DocumentTypeInput } from '../types/documentType.types';
import { DocumentTypeForm } from '../components/DocumentTypeForm';

const WRITER_ROLES = new Set(['GESTOR', 'COORDENADOR', 'DOC_CONTROL']);

/**
 * Página de gestão de Tipos de Documento do contrato (Fase 3.5).
 * Leitura liberada para membros do contrato; mutações apenas para
 * GESTOR/COORDENADOR/DOC_CONTROL (o backend reforça a autorização).
 */
export function DocumentTypesPage() {
  const { contract, role } = useContract();
  const contractId = Number(contract?.id ?? 0);
  const canManage = role !== null && WRITER_ROLES.has(role);

  const {
    documentTypes,
    isLoading,
    error,
    fetchDocumentTypes,
    createDocumentType,
    updateDocumentType,
    deleteDocumentType,
  } = useDocumentTypes(contractId);

  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<DocumentType | null>(null);

  useEffect(() => {
    if (contractId) {
      void fetchDocumentTypes();
    }
  }, [contractId, fetchDocumentTypes]);

  const handleCreate = () => {
    setEditing(null);
    setShowForm(true);
  };

  const handleEdit = (documentType: DocumentType) => {
    setEditing(documentType);
    setShowForm(true);
  };

  const handleCancel = () => {
    setShowForm(false);
    setEditing(null);
  };

  const handleSave = async (input: DocumentTypeInput) => {
    if (editing) {
      await updateDocumentType(editing.id, input);
    } else {
      await createDocumentType(input);
    }
    setShowForm(false);
    setEditing(null);
  };

  const handleDelete = async (documentType: DocumentType) => {
    const confirmed = window.confirm(
      `Remover o tipo de documento "${documentType.nome}" (${documentType.codigo})?`
    );
    if (!confirmed) return;
    try {
      await deleteDocumentType(documentType.id);
    } catch {
      // Erro exibido pelo estado `error` do hook (ex: 409 DOCUMENT_TYPE_IN_USE)
    }
  };

  if (!contract) {
    return <div className="p-4 text-gray-500">Carregando contrato...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
            <FileType className="w-6 h-6 text-blue-600" />
            Tipos de Documento
          </h1>
          <p className="text-gray-600 mt-1">
            Defina numeração automática, formato padrão (ISO 19650) e metadados dinâmicos por contrato.
          </p>
        </div>
        {canManage && !showForm && (
          <button
            type="button"
            onClick={handleCreate}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-lg transition-colors"
          >
            <Plus className="w-4 h-4" />
            Novo Tipo de Documento
          </button>
        )}
      </div>

      {error && (
        <div role="alert" className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg text-sm">
          {error}
        </div>
      )}

      {showForm ? (
        <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
          <h2 className="text-lg font-semibold text-gray-800 mb-4">
            {editing ? `Editar Tipo: ${editing.codigo}` : 'Novo Tipo de Documento'}
          </h2>
          <DocumentTypeForm
            key={editing?.id ?? 'new'}
            documentType={editing}
            onSave={handleSave}
            onCancel={handleCancel}
          />
        </div>
      ) : (
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
          {isLoading && documentTypes.length === 0 ? (
            <div className="text-center py-10 text-gray-500">Carregando tipos de documento...</div>
          ) : documentTypes.length === 0 ? (
            <div className="text-center py-12 px-4 text-gray-500">
              <p className="text-sm font-medium text-gray-600">
                Nenhum tipo de documento cadastrado neste contrato.
              </p>
              <p className="text-xs text-gray-400 mt-1">
                {canManage
                  ? 'Clique em "Novo Tipo de Documento" para configurar numeração e metadados.'
                  : 'Apenas Gestores, Coordenadores ou DOC_CONTROL podem cadastrar tipos.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase">Código</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase">Nome</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase">Numeração</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase">Formato</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase">Campos</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-gray-500 uppercase">Status</th>
                    {canManage && (
                      <th className="px-4 py-3 text-right text-xs font-semibold text-gray-500 uppercase">Ações</th>
                    )}
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-gray-100">
                  {documentTypes.map((documentType) => (
                    <tr key={documentType.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="inline-block px-2 py-0.5 bg-slate-100 text-slate-800 text-xs font-bold rounded font-mono">
                          {documentType.codigo}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-sm font-medium text-gray-900">{documentType.nome}</p>
                        {documentType.descricao && (
                          <p className="text-xs text-gray-500 line-clamp-1">{documentType.descricao}</p>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <code className="text-xs text-slate-700">{documentType.numberingPattern}</code>
                        <p className="text-[11px] text-gray-400 mt-0.5">
                          Ex.: {previewNumberingPattern(
                            documentType.numberingPattern,
                            { disciplina: 'CIV', projeto: 'PROJ', tipo: documentType.codigo },
                            1
                          )}
                        </p>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-sm text-gray-600">
                        {DOCUMENT_FORMAT_LABELS[documentType.format] ?? documentType.format}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-sm text-gray-600">
                        {documentType.fields.length} campo{documentType.fields.length !== 1 ? 's' : ''}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 text-xs font-semibold rounded-full ${
                            documentType.isActive
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-slate-100 text-slate-500 border border-slate-200'
                          }`}
                        >
                          {documentType.isActive ? 'Ativo' : 'Inativo'}
                        </span>
                      </td>
                      {canManage && (
                        <td className="px-4 py-3 whitespace-nowrap text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleEdit(documentType)}
                              aria-label={`Editar tipo ${documentType.codigo}`}
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded transition-colors"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Editar
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDelete(documentType)}
                              aria-label={`Remover tipo ${documentType.codigo}`}
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50 rounded transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Remover
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
