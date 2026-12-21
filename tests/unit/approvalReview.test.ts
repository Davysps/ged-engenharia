import { describe, it, expect } from 'vitest';
import {
  checklistFromTemplate,
  findUnknownChecklistLabels,
  getChecklistLabelIssues,
  mergeChecklist,
  parseStoredChecklist,
  pendingChecklistLabels,
} from '../../src/lib/approvalChecklist';
import {
  buildApprovalSignaturePayload,
  computeApprovalSignature,
  type ApprovalSignatureInput,
} from '../../src/lib/approvalSignature';
import { validateStageSequence } from '../../src/modules/workflowTemplates/workflowTemplate.lib';
import { workflowTemplateStageSchema } from '../../src/modules/workflowTemplates/workflowTemplate.schemas';

describe('approvalChecklist (Fase 4.2)', () => {
  it('converte rótulos do template em itens desmarcados e ignora inválidos', () => {
    expect(checklistFromTemplate(null)).toEqual([]);
    expect(checklistFromTemplate('nao-e-lista')).toEqual([]);
    expect(
      checklistFromTemplate(['  Cotas conferidas  ', '', 'Norma verificada', 42, null])
    ).toEqual([
      { label: 'Cotas conferidas', checked: false },
      { label: 'Norma verificada', checked: false },
    ]);
  });

  it('lê checklist persistido em formato legado (strings) e atual ({label, checked})', () => {
    expect(parseStoredChecklist(null)).toEqual([]);
    expect(parseStoredChecklist({ invalido: true })).toEqual([]);
    expect(
      parseStoredChecklist([
        'Item legado',
        { label: ' Marcado ', checked: true },
        { label: 'Desmarcado', checked: false },
        { label: '   ', checked: true },
        { label: 'Sem flag' },
        null,
        12,
      ])
    ).toEqual([
      { label: 'Item legado', checked: false },
      { label: 'Marcado', checked: true },
      { label: 'Desmarcado', checked: false },
      { label: 'Sem flag', checked: false },
    ]);
  });

  it('mescla submissão apenas sobre itens canônicos', () => {
    expect(mergeChecklist([], null)).toEqual([]);
    expect(
      mergeChecklist([], [{ label: '  Livre  ', checked: true }])
    ).toEqual([{ label: 'Livre', checked: true }]);

    const stored = [
      { label: 'Item A', checked: false },
      { label: 'Item B', checked: true },
      { label: 'Item C', checked: false },
    ];
    expect(
      mergeChecklist(stored, [
        { label: 'Item A', checked: true },
        { label: 'Item Desconhecido', checked: true },
      ])
    ).toEqual([
      { label: 'Item A', checked: true },
      { label: 'Item B', checked: true },
      { label: 'Item C', checked: false },
    ]);

    // Submissão vazia mantém o estado atual
    expect(mergeChecklist(stored, [])).toEqual(stored);
  });

  it('detecta rótulos desconhecidos e itens pendentes', () => {
    const stored = [
      { label: 'Item A', checked: true },
      { label: 'Item B', checked: false },
    ];
    expect(findUnknownChecklistLabels(stored, null)).toEqual([]);
    expect(findUnknownChecklistLabels([], [{ label: 'X', checked: true }])).toEqual([]);
    expect(
      findUnknownChecklistLabels(stored, [
        { label: 'Item A', checked: true },
        { label: '  Intruso  ', checked: false },
      ])
    ).toEqual(['Intruso']);

    expect(pendingChecklistLabels(stored)).toEqual(['Item B']);
    expect(pendingChecklistLabels([])).toEqual([]);
  });

  it('valida rótulos de checklist configurados no template', () => {
    expect(getChecklistLabelIssues(undefined)).toEqual([]);
    expect(getChecklistLabelIssues(null)).toEqual([]);
    expect(getChecklistLabelIssues(['Norma', 'Cotas'])).toEqual([]);
    expect(getChecklistLabelIssues('invalido')).toEqual(['O checklist deve ser uma lista de itens.']);
    expect(getChecklistLabelIssues(['A', 'A'])).toEqual(['Item de checklist duplicado: "A".']);
    expect(getChecklistLabelIssues(['   '])).toEqual(['O checklist não pode conter itens vazios.']);
    expect(getChecklistLabelIssues([123])).toEqual(['Cada item do checklist deve ser um texto.']);
    expect(getChecklistLabelIssues(['x'.repeat(256)])).toEqual([
      'Cada item do checklist deve ter no máximo 255 caracteres.',
    ]);
    const many = Array.from({ length: 21 }, (_, i) => `Item ${i}`);
    expect(getChecklistLabelIssues(many)).toEqual([
      'O checklist deve ter no máximo 20 itens.',
    ]);
  });

  it('integra a validação do checklist ao template e ao schema Zod do estágio', () => {
    const duplicateStages = [
      {
        stage: 'VERIFICACAO' as const,
        mode: 'SEQUENCIAL' as const,
        isOptional: false,
        checklist: ['Norma', 'Norma'],
      },
    ];
    expect(
      validateStageSequence(duplicateStages).some((msg) => msg.includes('Item de checklist duplicado'))
    ).toBe(true);
    expect(
      validateStageSequence([
        {
          stage: 'VERIFICACAO',
          mode: 'SEQUENCIAL',
          isOptional: false,
          checklist: ['x'.repeat(256)],
        },
      ]).some((msg) => msg.includes('255'))
    ).toBe(true);

    expect(
      workflowTemplateStageSchema.parse({
        stage: 'VERIFICACAO',
        checklist: ['  Norma verificada  ', 'Cotas conferidas'],
      }).checklist
    ).toEqual(['Norma verificada', 'Cotas conferidas']);

    expect(workflowTemplateStageSchema.parse({ stage: 'APROVACAO', checklist: null }).checklist).toBeNull();

    expect(() =>
      workflowTemplateStageSchema.parse({ stage: 'VERIFICACAO', checklist: ['A', 'A'] })
    ).toThrow();
    expect(() =>
      workflowTemplateStageSchema.parse({ stage: 'VERIFICACAO', checklist: [''] })
    ).toThrow();
    expect(() =>
      workflowTemplateStageSchema.parse({
        stage: 'VERIFICACAO',
        checklist: Array.from({ length: 21 }, (_, i) => `Item ${i}`),
      })
    ).toThrow();
  });
});

describe('approvalSignature (Fase 4.2)', () => {
  const baseInput: ApprovalSignatureInput = {
    contractId: 1,
    approvalId: 2,
    revisionId: 3,
    fileHash: 'abc',
    stage: 'VERIFICACAO',
    status: 'APROVADO',
    reviewerId: 4,
    reviewedAt: new Date('2026-12-20T12:00:00.000Z'),
    ip: null,
    comments: null,
    checklist: null,
  };

  it('mantém payload canônico com ordem fixa de chaves e data ISO', () => {
    expect(buildApprovalSignaturePayload(baseInput)).toBe(
      '{"contractId":1,"approvalId":2,"revisionId":3,"fileHash":"abc","stage":"VERIFICACAO","status":"APROVADO","reviewerId":4,"reviewedAt":"2026-12-20T12:00:00.000Z","ip":null,"comments":null,"checklist":null}'
    );
    expect(
      buildApprovalSignaturePayload({
        ...baseInput,
        reviewedAt: '2026-12-20T12:00:00.000Z',
        ip: '10.0.0.1',
        comments: 'Ressalva',
        checklist: [{ label: 'Norma', checked: true }],
      })
    ).toContain('"ip":"10.0.0.1"');
  });

  it('gera SHA-256 determinístico e sensível a cada campo do parecer', () => {
    const hash = computeApprovalSignature(baseInput);
    expect(hash).toBe('3c06327797b83812a3b1cc6365db98ce11a74f723a203ede7462d5d62fc8ad00');
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(computeApprovalSignature({ ...baseInput })).toBe(hash);

    const variations: ApprovalSignatureInput[] = [
      { ...baseInput, contractId: 9 },
      { ...baseInput, approvalId: 9 },
      { ...baseInput, revisionId: 9 },
      { ...baseInput, fileHash: 'def' },
      { ...baseInput, stage: 'APROVACAO' },
      { ...baseInput, status: 'REPROVADO' },
      { ...baseInput, reviewerId: 9 },
      { ...baseInput, reviewedAt: new Date('2026-12-20T12:00:00.001Z') },
      { ...baseInput, ip: '127.0.0.1' },
      { ...baseInput, comments: 'Comentário' },
      { ...baseInput, checklist: [{ label: 'Norma', checked: true }] },
      { ...baseInput, checklist: [{ label: 'Norma', checked: false }] },
    ];
    const hashes = new Set([hash, ...variations.map((input) => computeApprovalSignature(input))]);
    expect(hashes.size).toBe(variations.length + 1);
  });
});
