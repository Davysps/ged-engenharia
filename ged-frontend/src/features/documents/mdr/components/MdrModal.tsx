import { useEffect, useMemo, useRef, useState } from 'react';
import writeXlsxFile, { type Row } from 'write-excel-file/browser';
import { readSheet } from 'read-excel-file/browser';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileDown,
  FileSpreadsheet,
  FileUp,
  Info,
  Loader2,
  UploadCloud,
  X,
} from 'lucide-react';
import { getApiErrorMessage } from '../../../../lib/errors';
import { useDocumentTypes } from '../../../documentTypes/hooks/useDocumentTypes';
import { documentService } from '../../services/document.service';
import type { DocumentListItem } from '../../types/document.types';
import {
  MDR_CORE_FIELDS,
  MDR_CORE_FIELD_LABELS,
  MDR_IMPORT_CORE_FIELDS,
  buildMdrExportRows,
  collectMetadataFieldOptions,
  columnTargetFromValue,
  columnTargetToValue,
  detectMdrColumnTargets,
  mdrCellToString,
  parseMdrSheet,
  type MdrColumnMapping,
  type MdrExportDocument,
  type MdrExportOptions,
  type MdrMetadataFieldOption,
  type MdrCoreField,
  type MdrParseResult,
} from '../lib/mdr';

interface MdrModalProps {
  contractId: number;
  /** Documentos já carregados no acervo (fallback caso a listagem completa falhe). */
  documents: DocumentListItem[];
  disciplines: Array<{ id: number; nome: string; codigo: string }>;
  workPackages: Array<{ id: number; nome: string }>;
  onClose: () => void;
  onImported?: () => void;
}

type MdrTab = 'export' | 'import';
type ExportStatus = 'idle' | 'loading' | 'done' | 'error';

interface ImportRowResult {
  line: number;
  codigo: string;
  ok: boolean;
  message: string;
}

function toExportDocument(doc: DocumentListItem): MdrExportDocument {
  return {
    codigoDocumento: doc.codigoDocumento,
    titulo: doc.titulo,
    contractDiscipline: doc.contractDiscipline,
    workPackage: doc.workPackage,
    documentType: doc.documentType
      ? {
          codigo: doc.documentType.codigo,
          nome: doc.documentType.nome,
          format: doc.documentType.format,
        }
      : null,
    revisions: doc.revisions.map((revision) => ({
      versionLabel: revision.versionLabel,
      createdAt: revision.createdAt,
    })),
  };
}

function todayStamp(): string {
  return new Date().toISOString().slice(0, 10);
}

const HEADER_CELL_STYLE = {
  fontWeight: 'bold' as const,
  backgroundColor: '#e2e8f0',
  color: '#0f172a',
};

function toSheetRow(values: Array<string | number | boolean | null>): Row {
  return values.map((value) => (value === null || value === undefined ? '' : value));
}

/**
 * MDR 2.0 — Modal de Exportação/Importação do Master Document Register.
 *
 * Exportação: colunas configuráveis (inclui tipo de documento e metadados
 * dinâmicos obtidos das fichas) geradas no browser via `write-excel-file`.
 * Importação: leitura de `.xlsx` via `read-excel-file`, mapeamento de colunas
 * → campos, preview validado e criação em lote de documentos casca.
 */
export function MdrModal({
  contractId,
  documents,
  disciplines,
  workPackages,
  onClose,
  onImported,
}: MdrModalProps) {
  const [tab, setTab] = useState<MdrTab>('export');
  const { documentTypes, fetchDocumentTypes } = useDocumentTypes(contractId);

  // Listagem completa do contrato (base para exportação e códigos existentes)
  const [allDocuments, setAllDocuments] = useState<DocumentListItem[]>(documents);
  const [isLoadingDocuments, setIsLoadingDocuments] = useState(true);
  const [documentsError, setDocumentsError] = useState<string | null>(null);
  const refreshDocuments = async () => {
    try {
      const data = await documentService.listByContract(contractId);
      setAllDocuments(data);
      setDocumentsError(null);
      return data;
    } catch (error: unknown) {
      setDocumentsError(
        getApiErrorMessage(error, 'Não foi possível carregar todos os documentos do contrato.')
      );
      return null;
    }
  };

  useEffect(() => {
    void fetchDocumentTypes();
  }, [fetchDocumentTypes]);

  useEffect(() => {
    let cancelled = false;
    documentService
      .listByContract(contractId)
      .then((data) => {
        if (cancelled) return;
        setAllDocuments(data);
        setDocumentsError(null);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setDocumentsError(
          getApiErrorMessage(error, 'Não foi possível carregar todos os documentos do contrato.')
        );
      })
      .finally(() => {
        if (!cancelled) setIsLoadingDocuments(false);
      });
    return () => {
      cancelled = true;
    };
  }, [contractId]);

  const metadataFieldOptions = useMemo(
    () => collectMetadataFieldOptions(documentTypes),
    [documentTypes]
  );

  // ── Exportação ──────────────────────────────────────────────────────────────
  const [selectedColumns, setSelectedColumns] = useState<MdrCoreField[]>([
    ...MDR_CORE_FIELDS,
  ]);
  const [includeMetadata, setIncludeMetadata] = useState(false);
  const [exportStatus, setExportStatus] = useState<ExportStatus>('idle');
  const [exportMessage, setExportMessage] = useState<string | null>(null);

  const toggleColumn = (column: MdrCoreField) => {
    setSelectedColumns((previous) =>
      previous.includes(column)
        ? previous.filter((item) => item !== column)
        : MDR_CORE_FIELDS.filter(
            (field) => field === column || previous.includes(field)
          )
    );
    setExportStatus('idle');
    setExportMessage(null);
  };

  const handleExport = async () => {
    if (selectedColumns.length === 0) {
      setExportStatus('error');
      setExportMessage('Selecione ao menos uma coluna para exportar.');
      return;
    }
    setExportStatus('loading');
    setExportMessage(null);

    try {
      const listed = allDocuments.length > 0 ? allDocuments : documents;
      // Enriquece com a ficha completa (status do workflow, formato, metadados).
      const settled = await Promise.allSettled(
        listed.map((doc) => documentService.getById(doc.id))
      );
      let failures = 0;
      const enriched: MdrExportDocument[] = settled.map((result, index) => {
        const fallback = listed[index];
        if (result.status !== 'fulfilled') {
          failures += 1;
          return fallback ? toExportDocument(fallback) : { codigoDocumento: '', titulo: '' };
        }
        const detail = result.value;
        const revisions = detail.revisions ?? [];
        const current = revisions.length > 0 ? revisions[revisions.length - 1] : null;
        return {
          codigoDocumento: detail.codigoDocumento,
          titulo: detail.titulo,
          contractDiscipline: detail.contractDiscipline,
          workPackage: detail.workPackage,
          documentType: detail.documentType
            ? {
                codigo: detail.documentType.codigo,
                nome: detail.documentType.nome,
                format: detail.documentType.format,
              }
            : null,
          format: current?.format ?? detail.documentType?.format ?? null,
          metadata: detail.metadata,
          revisions: revisions.map((revision) => ({
            versionLabel: revision.versionLabel,
            status: revision.status,
            createdAt: revision.createdAt,
            approvalWorkflows: (revision.approvalWorkflows ?? []).map((workflow) => ({
              status: workflow.status,
            })),
          })),
        };
      });

      let metadataFields: MdrMetadataFieldOption[] = [];
      if (includeMetadata) {
        const keys = new Set<string>();
        for (const doc of enriched) {
          for (const [key, value] of Object.entries(doc.metadata ?? {})) {
            if (value !== null && value !== undefined && value !== '') keys.add(key);
          }
        }
        metadataFields = [...keys]
          .map((key) => ({
            key,
            nome: metadataFieldOptions.find((option) => option.key === key)?.nome ?? key,
          }))
          .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
      }

      const options: MdrExportOptions = {
        columns: MDR_CORE_FIELDS.filter((field) => selectedColumns.includes(field)),
        metadataFields,
      };
      const dataRows = buildMdrExportRows(enriched, options);
      const [header, ...body] = dataRows;
      const headerLabels = (header ?? []).map((value) => String(value));
      const sheetRows: Row[] = [
        headerLabels.map((value) => ({ value, type: String, ...HEADER_CELL_STYLE })),
        ...body.map((row) => toSheetRow(row)),
      ];

      const widths = headerLabels.map((label) => ({
        width:
          label === 'Título'
            ? 48
            : label === 'Código do Documento'
              ? 28
              : label.startsWith('Data')
                ? 20
                : 26,
      }));

      await writeXlsxFile(sheetRows, { sheet: 'MDR', columns: widths }).toFile(
        `MDR_Contrato_${contractId}_${todayStamp()}.xlsx`
      );

      const failedNote = failures > 0 ? ` (${failures} ficha(s) usaram dados parciais)` : '';
      setExportStatus('done');
      setExportMessage(
        `MDR exportado com ${enriched.length} documento(s) e ${headerLabels.length} coluna(s)${failedNote}.`
      );
    } catch (error: unknown) {
      setExportStatus('error');
      setExportMessage(getApiErrorMessage(error, 'Não foi possível exportar o MDR.'));
    }
  };

  const handleDownloadTemplate = async () => {
    try {
      const headers = [
        ...MDR_IMPORT_CORE_FIELDS.map((field) => MDR_CORE_FIELD_LABELS[field]),
        ...metadataFieldOptions.map((field) => field.nome),
      ];
      const headerRow: Row = headers.map((label) => ({
        value: label,
        type: String,
        ...HEADER_CELL_STYLE,
      }));
      await writeXlsxFile([headerRow], {
        sheet: 'MDR',
        columns: headers.map((label) => ({ width: label === 'Título' ? 48 : 28 })),
      }).toFile(`Modelo_Importacao_MDR_${todayStamp()}.xlsx`);
    } catch (error: unknown) {
      setReadError(getApiErrorMessage(error, 'Não foi possível gerar a planilha modelo.'));
    }
  };

  // ── Importação ──────────────────────────────────────────────────────────────
  const [fileName, setFileName] = useState<string | null>(null);
  const [sheetRows, setSheetRows] = useState<unknown[][] | null>(null);
  const [mapping, setMapping] = useState<MdrColumnMapping | null>(null);
  const [isReadingFile, setIsReadingFile] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [importResults, setImportResults] = useState<ImportRowResult[] | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const parsed: MdrParseResult | null = useMemo(() => {
    if (!sheetRows || !mapping) return null;
    return parseMdrSheet(sheetRows, mapping, {
      documentTypes,
      disciplines,
      workPackages,
      existingCodes: allDocuments.map((doc) => doc.codigoDocumento),
    });
  }, [sheetRows, mapping, documentTypes, disciplines, workPackages, allDocuments]);

  const resetImportFile = () => {
    setFileName(null);
    setSheetRows(null);
    setMapping(null);
    setReadError(null);
    setImportResults(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleFileChange = async (file: File | null) => {
    setImportResults(null);
    setReadError(null);
    if (!file) {
      resetImportFile();
      return;
    }
    setFileName(file.name);
    setIsReadingFile(true);
    setSheetRows(null);
    setMapping(null);
    try {
      const rows = (await readSheet(file)) as unknown[][];
      if (!rows || rows.length === 0) {
        setReadError('A planilha está vazia.');
        return;
      }
      const headers = (rows[0] ?? []).map((cell) => mdrCellToString(cell));
      if (headers.every((header) => header.trim() === '')) {
        setReadError('A primeira linha da planilha deve conter os cabeçalhos das colunas.');
        return;
      }
      const detected = detectMdrColumnTargets(headers, metadataFieldOptions);
      setSheetRows(rows);
      setMapping(detected);
    } catch (error: unknown) {
      const detail = error instanceof Error && error.message ? ` (${error.message})` : '';
      setReadError(`Não foi possível ler a planilha .xlsx${detail}. Verifique o arquivo e tente novamente.`);
    } finally {
      setIsReadingFile(false);
    }
  };

  const handleMappingChange = (columnIndex: number, value: string) => {
    setImportResults(null);
    setMapping((previous) => {
      if (!previous) return previous;
      const next = [...previous];
      next[columnIndex] = columnTargetFromValue(value, metadataFieldOptions);
      return next;
    });
  };

  const handleImport = async () => {
    if (!parsed || parsed.validCount === 0 || isImporting) return;
    setIsImporting(true);
    setImportResults(null);
    const results: ImportRowResult[] = [];
    const createdCodes: Array<{ codigoDocumento: string; titulo: string }> = [];

    for (const row of parsed.rows) {
      if (!row.valid) continue;
      const values = row.values;
      try {
        const response = await documentService.createDocument({
          contractId,
          ...(values.codigoDocumento ? { codigoDocumento: values.codigoDocumento } : {}),
          titulo: values.titulo,
          ...(values.documentTypeId !== null ? { documentTypeId: values.documentTypeId } : {}),
          ...(values.contractDisciplineId !== null
            ? { contractDisciplineId: values.contractDisciplineId }
            : {}),
          ...(values.workPackageId !== null ? { workPackageId: values.workPackageId } : {}),
          format: values.format,
          ...(Object.keys(values.metadata).length > 0 ? { metadata: values.metadata } : {}),
        });
        results.push({
          line: row.line,
          codigo: response.codigoDocumento,
          ok: true,
          message: 'Documento criado com sucesso.',
        });
        createdCodes.push({ codigoDocumento: response.codigoDocumento, titulo: values.titulo });
      } catch (error: unknown) {
        results.push({
          line: row.line,
          codigo: values.codigoDocumento ?? '(automático)',
          ok: false,
          message: getApiErrorMessage(error, 'Erro ao criar o documento.'),
        });
      }
    }

    setImportResults(results);
    setIsImporting(false);
    if (createdCodes.length > 0) {
      setAllDocuments((previous) => [
        ...previous,
        ...createdCodes.map((created) => ({
          id: -1,
          codigoDocumento: created.codigoDocumento,
          titulo: created.titulo,
          contractDiscipline: null,
          workPackage: null,
          revisions: [],
        })),
      ]);
      onImported?.();
    }
    void refreshDocuments();
  };

  const cardCount = allDocuments.length || documents.length;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="MDR — Master Document Register"
      data-testid="mdr-modal"
    >
      <div className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Cabeçalho */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-800">
              <FileSpreadsheet className="h-5 w-5 text-emerald-600" />
              MDR 2.0 — Master Document Register
            </h2>
            <p className="text-[11px] text-slate-500">
              {cardCount} documento(s) no contrato · exportação com metadados dinâmicos e
              importação em lote de documentos casca
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex rounded-lg border border-slate-200 bg-white p-0.5" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'export'}
                onClick={() => setTab('export')}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  tab === 'export'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Download className="h-3.5 w-3.5" />
                Exportar
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'import'}
                onClick={() => setTab('import')}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  tab === 'import'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <UploadCloud className="h-3.5 w-3.5" />
                Importar
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar MDR"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {documentsError && (
          <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-5 py-2 text-xs text-amber-800">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            {documentsError} Exibindo os documentos já carregados no acervo.
          </div>
        )}

        {/* Conteúdo */}
        <div className="flex-1 overflow-auto bg-slate-50 p-5">
          {tab === 'export' ? (
            <div className="space-y-4" data-testid="mdr-export-panel">
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <h3 className="mb-1 flex items-center gap-2 text-sm font-bold text-slate-800">
                  <Download className="h-4 w-4 text-emerald-600" />
                  Colunas do MDR
                </h3>
                <p className="mb-3 text-xs text-slate-500">
                  Selecione as colunas que devem compor a planilha exportada. As fichas dos
                  documentos são consultadas para preencher status do workflow, formato e
                  metadados.
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {MDR_CORE_FIELDS.map((field) => (
                    <label
                      key={field}
                      className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <input
                        type="checkbox"
                        checked={selectedColumns.includes(field)}
                        onChange={() => toggleColumn(field)}
                        className="h-3.5 w-3.5 accent-emerald-600"
                      />
                      {MDR_CORE_FIELD_LABELS[field]}
                    </label>
                  ))}
                </div>

                <label className="mt-3 flex cursor-pointer items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-xs font-medium text-emerald-800">
                  <input
                    type="checkbox"
                    checked={includeMetadata}
                    onChange={(event) => {
                      setIncludeMetadata(event.target.checked);
                      setExportStatus('idle');
                      setExportMessage(null);
                    }}
                    className="h-3.5 w-3.5 accent-emerald-600"
                  />
                  Incluir metadados dinâmicos preenchidos (colunas dos tipos de documento)
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => void handleExport()}
                  disabled={exportStatus === 'loading' || isLoadingDocuments}
                  className="flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {exportStatus === 'loading' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <FileDown className="h-4 w-4" />
                  )}
                  {exportStatus === 'loading' ? 'Gerando MDR...' : 'Exportar MDR (.xlsx)'}
                </button>
                {isLoadingDocuments && (
                  <span className="text-xs text-slate-500">Atualizando lista de documentos...</span>
                )}
              </div>

              {exportMessage && (
                <div
                  role={exportStatus === 'error' ? 'alert' : 'status'}
                  className={`flex items-start gap-2 rounded-lg border px-4 py-3 text-xs ${
                    exportStatus === 'error'
                      ? 'border-rose-200 bg-rose-50 text-rose-700'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  }`}
                >
                  {exportStatus === 'error' ? (
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  ) : (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  )}
                  {exportMessage}
                </div>
              )}

              <div className="flex items-start gap-2 rounded-lg border border-slate-200 bg-white p-3 text-[11px] text-slate-500">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                <span>
                  A planilha é gerada no seu navegador com as colunas selecionadas. Metadados
                  dinâmicos só aparecem quando preenchidos em pelo menos um documento.
                </span>
              </div>
            </div>
          ) : (
            <div className="space-y-4" data-testid="mdr-import-panel">
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="mb-1 flex items-center gap-2 text-sm font-bold text-slate-800">
                      <FileUp className="h-4 w-4 text-emerald-600" />
                      Importar planilha MDR
                    </h3>
                    <p className="max-w-2xl text-xs text-slate-500">
                      Selecione um arquivo <code>.xlsx</code>. As colunas são mapeadas
                      automaticamente pelos cabeçalhos (Código, Título, Disciplina, Pacote, Tipo,
                      Formato e campos de metadados). Cada linha válida cria um documento casca
                      (sem arquivo físico) no contrato.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDownloadTemplate()}
                    className="flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    Baixar modelo
                  </button>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    aria-label="Selecionar planilha MDR (.xlsx)"
                    onChange={(event) => void handleFileChange(event.target.files?.[0] ?? null)}
                    className="block w-full max-w-md text-xs text-slate-500 file:mr-3 file:cursor-pointer file:rounded-lg file:border-0 file:bg-emerald-50 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-emerald-700 hover:file:bg-emerald-100"
                  />
                  {isReadingFile && (
                    <span className="flex items-center gap-1.5 text-xs text-slate-500">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Lendo planilha...
                    </span>
                  )}
                  {fileName && !isReadingFile && (
                    <span className="text-xs text-slate-500">
                      Arquivo: <span className="font-medium text-slate-700">{fileName}</span>
                    </span>
                  )}
                </div>

                {readError && (
                  <div
                    role="alert"
                    className="mt-3 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
                  >
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    {readError}
                  </div>
                )}
              </div>

              {parsed && mapping && sheetRows && (
                <>
                  {/* Mapeamento de colunas */}
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-slate-800">Mapeamento de colunas</h3>
                      <span className="text-[11px] text-slate-500">
                        {parsed.headers.length} coluna(s) · {parsed.validCount} linha(s) válida(s)
                        {parsed.invalidCount > 0 ? ` · ${parsed.invalidCount} com erro(s)` : ''}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                      {parsed.headers.map((header, columnIndex) => {
                        const target = mapping[columnIndex] ?? { kind: 'ignore' as const };
                        return (
                          <div
                            key={`${header}-${columnIndex}`}
                            className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2"
                          >
                            <span
                              className="min-w-0 flex-1 truncate text-xs font-medium text-slate-700"
                              title={header || `(coluna ${columnIndex + 1})`}
                            >
                              {header || `(coluna ${columnIndex + 1})`}
                            </span>
                            <select
                              aria-label={`Mapear coluna ${header || columnIndex + 1}`}
                              value={columnTargetToValue(target)}
                              onChange={(event) =>
                                handleMappingChange(columnIndex, event.target.value)
                              }
                              className="max-w-[220px] rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 focus:border-emerald-600 focus:outline-none"
                            >
                              <option value="ignore">Ignorar coluna</option>
                              <optgroup label="Campos do documento">
                                {MDR_IMPORT_CORE_FIELDS.map((field) => (
                                  <option key={field} value={`core:${field}`}>
                                    {MDR_CORE_FIELD_LABELS[field]}
                                  </option>
                                ))}
                              </optgroup>
                              {metadataFieldOptions.length > 0 && (
                                <optgroup label="Metadados dinâmicos">
                                  {metadataFieldOptions.map((field) => (
                                    <option key={field.key} value={`metadata:${field.key}`}>
                                      {field.nome} ({field.key})
                                    </option>
                                  ))}
                                </optgroup>
                              )}
                            </select>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Preview validado */}
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-slate-800">Pré-visualização</h3>
                      <div className="flex items-center gap-2 text-[11px]">
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800">
                          {parsed.validCount} válida(s)
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 font-semibold ${
                            parsed.invalidCount > 0
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {parsed.invalidCount} com erro(s)
                        </span>
                      </div>
                    </div>

                    {parsed.rows.length === 0 ? (
                      <p className="py-6 text-center text-xs text-slate-400">
                        Nenhuma linha de dados encontrada na planilha.
                      </p>
                    ) : (
                      <div className="max-h-72 overflow-auto rounded-lg border border-slate-200">
                        <table className="w-full text-left text-[11px]">
                          <thead className="sticky top-0 bg-slate-100 text-slate-500">
                            <tr>
                              <th className="px-2 py-1.5 font-semibold">Linha</th>
                              <th className="px-2 py-1.5 font-semibold">Código</th>
                              <th className="px-2 py-1.5 font-semibold">Título</th>
                              <th className="px-2 py-1.5 font-semibold">Tipo</th>
                              <th className="px-2 py-1.5 font-semibold">Disciplina</th>
                              <th className="px-2 py-1.5 font-semibold">Pacote</th>
                              <th className="px-2 py-1.5 font-semibold">Formato</th>
                              <th className="px-2 py-1.5 font-semibold">Validação</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {parsed.rows.slice(0, 100).map((row) => (
                              <tr
                                key={row.line}
                                className={row.valid ? 'bg-white' : 'bg-rose-50/40'}
                                data-testid={`mdr-preview-row-${row.line}`}
                              >
                                <td className="px-2 py-1.5 font-mono text-slate-400">{row.line}</td>
                                <td className="px-2 py-1.5 font-mono font-semibold text-slate-700">
                                  {row.values.codigoDocumento ?? '(automático)'}
                                </td>
                                <td className="max-w-[220px] truncate px-2 py-1.5 text-slate-700">
                                  {row.values.titulo || '—'}
                                </td>
                                <td className="px-2 py-1.5 text-slate-600">
                                  {row.values.documentTypeLabel ?? '—'}
                                </td>
                                <td className="px-2 py-1.5 text-slate-600">
                                  {row.values.contractDisciplineLabel ?? '—'}
                                </td>
                                <td className="px-2 py-1.5 text-slate-600">
                                  {row.values.workPackageLabel ?? '—'}
                                </td>
                                <td className="px-2 py-1.5 font-mono text-slate-600">
                                  {row.values.format}
                                </td>
                                <td className="px-2 py-1.5">
                                  {row.valid ? (
                                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                                      <CheckCircle2 className="h-3 w-3" />
                                      Válida
                                    </span>
                                  ) : (
                                    <ul className="space-y-0.5 text-rose-700">
                                      {row.errors.map((error) => (
                                        <li key={error} className="flex items-start gap-1">
                                          <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
                                          <span>{error}</span>
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    {parsed.rows.length > 100 && (
                      <p className="mt-1 text-[11px] text-slate-400">
                        Exibindo as primeiras 100 linhas de {parsed.rows.length}.
                      </p>
                    )}

                    <div className="mt-3 flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => void handleImport()}
                        disabled={parsed.validCount === 0 || isImporting}
                        className="flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {isImporting ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <UploadCloud className="h-4 w-4" />
                        )}
                        {isImporting
                          ? 'Importando documentos...'
                          : `Importar ${parsed.validCount} documento(s)`}
                      </button>
                      <span className="text-[11px] text-slate-500">
                        Documentos criados sem arquivo físico (casca); suba a revisão R0 depois
                        pelo acervo.
                      </span>
                    </div>
                  </div>
                </>
              )}

              {importResults && importResults.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <h3 className="mb-2 text-sm font-bold text-slate-800">Resultado da importação</h3>
                  <ul className="max-h-48 space-y-1 overflow-auto text-xs">
                    {importResults.map((result) => (
                      <li
                        key={`${result.line}-${result.codigo}`}
                        className={`flex items-start gap-2 rounded-md px-2 py-1 ${
                          result.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {result.ok ? (
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        )}
                        <span>
                          Linha {result.line} · <span className="font-mono font-semibold">{result.codigo}</span>{' '}
                          — {result.message}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default MdrModal;
