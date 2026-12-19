import { useCallback, useState } from 'react';
import { getApiErrorMessage } from '../../../lib/errors';
import { documentTypeService } from '../services/documentType.service';
import type {
  DocumentType,
  DocumentTypeInput,
  UpdateDocumentTypeInput,
} from '../types/documentType.types';

function sortDocumentTypes(list: DocumentType[]): DocumentType[] {
  return [...list].sort(
    (a, b) => a.nome.localeCompare(b.nome, 'pt-BR') || a.id - b.id
  );
}

/**
 * Hook de ciclo de vida dos Tipos de Documento de um contrato (tenant).
 * Encapsula loading/erro e mantém a lista local sincronizada após mutações.
 */
export function useDocumentTypes(contractId: number) {
  const [documentTypes, setDocumentTypes] = useState<DocumentType[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchDocumentTypes = useCallback(async () => {
    if (!contractId) return;
    setIsLoading(true);
    setError(null);
    try {
      const data = await documentTypeService.list(contractId);
      setDocumentTypes(sortDocumentTypes(data));
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, 'Erro ao carregar tipos de documento.'));
    } finally {
      setIsLoading(false);
    }
  }, [contractId]);

  const createDocumentType = useCallback(
    async (input: DocumentTypeInput): Promise<DocumentType> => {
      setIsLoading(true);
      try {
        const created = await documentTypeService.create(contractId, input);
        setDocumentTypes((prev) => sortDocumentTypes([...prev, created]));
        return created;
      } catch (err: unknown) {
        const message = getApiErrorMessage(err, 'Erro ao criar tipo de documento.');
        throw new Error(message, { cause: err });
      } finally {
        setIsLoading(false);
      }
    },
    [contractId]
  );

  const updateDocumentType = useCallback(
    async (documentTypeId: number, input: UpdateDocumentTypeInput): Promise<DocumentType> => {
      setIsLoading(true);
      try {
        const updated = await documentTypeService.update(contractId, documentTypeId, input);
        setDocumentTypes((prev) =>
          sortDocumentTypes(prev.map((item) => (item.id === documentTypeId ? updated : item)))
        );
        return updated;
      } catch (err: unknown) {
        const message = getApiErrorMessage(err, 'Erro ao atualizar tipo de documento.');
        throw new Error(message, { cause: err });
      } finally {
        setIsLoading(false);
      }
    },
    [contractId]
  );

  const deleteDocumentType = useCallback(
    async (documentTypeId: number): Promise<void> => {
      setIsLoading(true);
      setError(null);
      try {
        await documentTypeService.remove(contractId, documentTypeId);
        setDocumentTypes((prev) => prev.filter((item) => item.id !== documentTypeId));
      } catch (err: unknown) {
        const message = getApiErrorMessage(err, 'Erro ao remover tipo de documento.');
        setError(message);
        throw new Error(message, { cause: err });
      } finally {
        setIsLoading(false);
      }
    },
    [contractId]
  );

  return {
    documentTypes,
    isLoading,
    error,
    fetchDocumentTypes,
    createDocumentType,
    updateDocumentType,
    deleteDocumentType,
  };
}
