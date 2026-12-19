import { describe, expect, it } from 'vitest';
import { getViewerFileKind } from '../../../src/features/documents/viewer/lib/fileKind';

describe('getViewerFileKind', () => {
  it('detecta PDF e DXF pelo nome ou URL, ignorando query string e caixa', () => {
    expect(getViewerFileKind('planta.pdf', 'https://cdn/arquivo')).toBe('pdf');
    expect(getViewerFileKind('PLANTA.PDF?token=123', 'blob:url')).toBe('pdf');
    expect(getViewerFileKind('desenho.dxf', 'https://cdn/sem-extensao')).toBe('dxf');
    expect(getViewerFileKind('sem-extensao', 'https://cdn/pasta/DESENHO.DXF?X-Amz-Signature=abc')).toBe(
      'dxf'
    );
  });

  it('classifica outros formatos para o fallback nativo do navegador', () => {
    expect(getViewerFileKind('contrato.docx', 'https://cdn/contrato.docx')).toBe('other');
    expect(getViewerFileKind('', 'https://cdn/arquivo.pdf.txt')).toBe('other');
    expect(getViewerFileKind('relatorio.pdf.bak', 'https://cdn/arquivo')).toBe('other');
    expect(getViewerFileKind('', '')).toBe('other');
  });
});
