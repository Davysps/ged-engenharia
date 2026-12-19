import { beforeEach, describe, expect, it, vi } from 'vitest';
import { documentTypeService } from '../../src/features/documentTypes/services/documentType.service';
import type { DocumentType } from '../../src/features/documentTypes/types/documentType.types';

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

vi.mock('../../src/lib/axios', () => ({ api: apiMock }));

const fixture = { id: 7, codigo: 'PLT' } as DocumentType;

describe('documentTypeService — contrato de API (Fase 3.5)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('lista tipos do contrato com query contractId', async () => {
    apiMock.get.mockResolvedValue({ data: { documentTypes: [fixture] } });
    await expect(documentTypeService.list(12)).resolves.toEqual([fixture]);
    expect(apiMock.get).toHaveBeenCalledWith('/document-types', {
      params: { contractId: 12 },
    });
  });

  it('retorna lista vazia quando resposta não traz documentTypes', async () => {
    apiMock.get.mockResolvedValue({ data: {} });
    await expect(documentTypeService.list(12)).resolves.toEqual([]);
  });

  it('busca tipo por id no contrato', async () => {
    apiMock.get.mockResolvedValue({ data: fixture });
    await expect(documentTypeService.getById(12, 7)).resolves.toBe(fixture);
    expect(apiMock.get).toHaveBeenCalledWith('/document-types/7', {
      params: { contractId: 12 },
    });
  });

  it('cria tipo enviando payload e contrato na query', async () => {
    const input = {
      nome: 'Planta',
      codigo: 'PLT',
      numberingPattern: '{DISC}-{TIPO}-{SEQ:04d}',
    };
    apiMock.post.mockResolvedValue({ data: fixture });
    await expect(documentTypeService.create(12, input)).resolves.toBe(fixture);
    expect(apiMock.post).toHaveBeenCalledWith('/document-types', input, {
      params: { contractId: 12 },
    });
  });

  it('atualiza tipo via PATCH no contrato', async () => {
    const input = { nome: 'Planta Atualizada' };
    apiMock.patch.mockResolvedValue({ data: fixture });
    await expect(documentTypeService.update(12, 7, input)).resolves.toBe(fixture);
    expect(apiMock.patch).toHaveBeenCalledWith('/document-types/7', input, {
      params: { contractId: 12 },
    });
  });

  it('remove tipo via DELETE no contrato', async () => {
    apiMock.delete.mockResolvedValue({ data: fixture });
    await expect(documentTypeService.remove(12, 7)).resolves.toBe(fixture);
    expect(apiMock.delete).toHaveBeenCalledWith('/document-types/7', {
      params: { contractId: 12 },
    });
  });
});
