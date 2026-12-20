import { api } from '../../../lib/axios';
import type {
  DocumentType,
  DocumentTypeInput,
  UpdateDocumentTypeInput,
} from '../types/documentType.types';

/**
 * Service de integração com a API de Tipos de Documento (Fase 3.2/3.5).
 *
 * Rotas: `/document-types?contractId=X` — o tenant é validado no backend
 * (membro do contrato lê; GESTOR/COORDENADOR/DOC_CONTROL escreve).
 */
export const documentTypeService = {
  async list(contractId: number): Promise<DocumentType[]> {
    const response = await api.get<{ documentTypes: DocumentType[] }>('/document-types', {
      params: { contractId },
    });
    return response.data.documentTypes ?? [];
  },

  async getById(contractId: number, documentTypeId: number): Promise<DocumentType> {
    const response = await api.get<DocumentType>(`/document-types/${documentTypeId}`, {
      params: { contractId },
    });
    return response.data;
  },

  async create(contractId: number, input: DocumentTypeInput): Promise<DocumentType> {
    const response = await api.post<DocumentType>('/document-types', input, {
      params: { contractId },
    });
    return response.data;
  },

  async update(
    contractId: number,
    documentTypeId: number,
    input: UpdateDocumentTypeInput
  ): Promise<DocumentType> {
    const response = await api.patch<DocumentType>(
      `/document-types/${documentTypeId}`,
      input,
      { params: { contractId } }
    );
    return response.data;
  },

  async remove(contractId: number, documentTypeId: number): Promise<DocumentType> {
    const response = await api.delete<DocumentType>(`/document-types/${documentTypeId}`, {
      params: { contractId },
    });
    return response.data;
  },
};
