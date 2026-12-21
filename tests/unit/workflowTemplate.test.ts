import { describe, it, expect } from 'vitest';
import {
  CANONICAL_STAGE_ORDER,
  STANDARD_WORKFLOW_STAGES,
  computeDueAt,
  orderStages,
  resolveAllowedRoles,
  resolveInitialStage,
  resolveNextInternalStage,
  shouldRunClientStage,
  validateStageSequence,
  type StageConfig,
} from '../../src/modules/workflowTemplates/workflowTemplate.lib';
import {
  createWorkflowTemplateSchema,
  updateWorkflowTemplateSchema,
  workflowTemplateStageSchema,
} from '../../src/modules/workflowTemplates/workflowTemplate.schemas';

const baseStages: StageConfig[] = [
  { stage: 'VERIFICACAO', mode: 'SEQUENCIAL', isOptional: false },
  { stage: 'APROVACAO', mode: 'SEQUENCIAL', isOptional: false },
  { stage: 'CLIENTE', mode: 'SEQUENCIAL', isOptional: false },
];

describe('WorkflowTemplate lib (Fase 4.1)', () => {
  it('mantém a ordem canônica dos 3 estágios', () => {
    expect(CANONICAL_STAGE_ORDER).toEqual(['VERIFICACAO', 'APROVACAO', 'CLIENTE']);
    expect(STANDARD_WORKFLOW_STAGES.map((s) => s.stage)).toEqual(CANONICAL_STAGE_ORDER);
  });

  it('valida sequência padrão e aponta problemas em configurações inválidas', () => {
    expect(validateStageSequence(baseStages)).toEqual([]);

    expect(validateStageSequence([])).toContain('O template deve possuir ao menos um estágio.');

    const outOfOrder: StageConfig[] = [
      { stage: 'APROVACAO', mode: 'SEQUENCIAL', isOptional: false },
      { stage: 'VERIFICACAO', mode: 'SEQUENCIAL', isOptional: false },
    ];
    expect(validateStageSequence(outOfOrder).some((m) => m.includes('ordem'))).toBe(true);

    const duplicated: StageConfig[] = [
      { stage: 'VERIFICACAO', mode: 'SEQUENCIAL', isOptional: false },
      { stage: 'VERIFICACAO', mode: 'SEQUENCIAL', isOptional: true },
    ];
    expect(validateStageSequence(duplicated).some((m) => m.includes('duplicado'))).toBe(true);

    const missingVerification: StageConfig[] = [
      { stage: 'APROVACAO', mode: 'SEQUENCIAL', isOptional: false },
    ];
    expect(
      validateStageSequence(missingVerification).some((m) => m.includes('deve incluir o estágio VERIFICACAO'))
    ).toBe(true);

    const badSla: StageConfig[] = [
      { stage: 'VERIFICACAO', mode: 'SEQUENCIAL', isOptional: false, slaHours: 0 },
    ];
    expect(validateStageSequence(badSla).some((m) => m.includes('SLA inválido'))).toBe(true);
    expect(
      validateStageSequence([
        { stage: 'VERIFICACAO', mode: 'SEQUENCIAL', isOptional: false, slaHours: 9000 },
      ]).some((m) => m.includes('SLA inválido'))
    ).toBe(true);

    const clientRole: StageConfig[] = [
      { stage: 'VERIFICACAO', mode: 'SEQUENCIAL', isOptional: false },
      {
        stage: 'CLIENTE',
        mode: 'SEQUENCIAL',
        isOptional: false,
        requiredRole: 'GESTOR',
      },
    ];
    expect(validateStageSequence(clientRole).some((m) => m.includes('CLIENTE não aceita'))).toBe(true);

    const badApprovalRole: StageConfig[] = [
      { stage: 'VERIFICACAO', mode: 'SEQUENCIAL', isOptional: false },
      {
        stage: 'APROVACAO',
        mode: 'SEQUENCIAL',
        isOptional: false,
        requiredRole: 'ENGENHEIRO',
      },
    ];
    expect(validateStageSequence(badApprovalRole).some((m) => m.includes('não é permitido'))).toBe(true);
  });

  it('ordena estágios canonicamente e atribui ordem sequencial', () => {
    const ordered = orderStages([
      { stage: 'CLIENTE' as const, nome: 'c' },
      { stage: 'VERIFICACAO' as const, nome: 'v' },
      { stage: 'APROVACAO' as const, nome: 'a' },
    ]);
    expect(ordered.map((s) => s.stage)).toEqual(['VERIFICACAO', 'APROVACAO', 'CLIENTE']);
    expect(ordered.map((s) => s.ordem)).toEqual([1, 2, 3]);
    expect(ordered[1].nome).toBe('a');
  });

  it('resolve o estágio inicial pulando opcionais e usando fallback VERIFICACAO', () => {
    expect(resolveInitialStage(null)).toBe('VERIFICACAO');
    expect(resolveInitialStage([])).toBe('VERIFICACAO');
    expect(resolveInitialStage(baseStages)).toBe('VERIFICACAO');
    expect(
      resolveInitialStage([
        { stage: 'VERIFICACAO', mode: 'SEQUENCIAL', isOptional: true },
        { stage: 'APROVACAO', mode: 'SEQUENCIAL', isOptional: false },
      ])
    ).toBe('APROVACAO');
  });

  it('resolve o próximo estágio interno (pula opcionais e nunca cria CLIENTE)', () => {
    // Sem template: legado VERIFICACAO → APROVACAO.
    expect(resolveNextInternalStage(null, 'VERIFICACAO')?.stage).toBe('APROVACAO');
    expect(resolveNextInternalStage(undefined, 'APROVACAO')).toBeNull();

    // Template completo: APROVACAO opcional é pulada.
    expect(
      resolveNextInternalStage(
        [
          { stage: 'VERIFICACAO', mode: 'SEQUENCIAL', isOptional: false },
          { stage: 'APROVACAO', mode: 'SEQUENCIAL', isOptional: true },
          { stage: 'CLIENTE', mode: 'SEQUENCIAL', isOptional: false },
        ],
        'VERIFICACAO'
      )
    ).toBeNull();

    // Template com APROVACAO ativa.
    expect(resolveNextInternalStage(baseStages, 'VERIFICACAO')?.stage).toBe('APROVACAO');
    // Após APROVACAO o próximo interno é null (CLIENTE é disparado pela GRD).
    expect(resolveNextInternalStage(baseStages, 'APROVACAO')).toBeNull();
  });

  it('decide se o estágio CLIENTE roda após a GRD', () => {
    expect(shouldRunClientStage(null)).toBe(true);
    expect(shouldRunClientStage(baseStages)).toBe(true);
    expect(
      shouldRunClientStage([
        { stage: 'VERIFICACAO', mode: 'SEQUENCIAL', isOptional: false },
        { stage: 'CLIENTE', mode: 'SEQUENCIAL', isOptional: false },
      ])
    ).toBe(true);
    expect(
      shouldRunClientStage([
        { stage: 'VERIFICACAO', mode: 'SEQUENCIAL', isOptional: false },
        { stage: 'CLIENTE', mode: 'SEQUENCIAL', isOptional: true },
      ])
    ).toBe(false);
    expect(
      shouldRunClientStage([{ stage: 'VERIFICACAO', mode: 'SEQUENCIAL', isOptional: false }])
    ).toBe(false);
  });

  it('resolve papéis permitidos e calcula dueAt pelo SLA', () => {
    expect(resolveAllowedRoles('VERIFICACAO')).toEqual(['GESTOR', 'COORDENADOR', 'ENGENHEIRO']);
    expect(resolveAllowedRoles('APROVACAO')).toEqual(['GESTOR', 'COORDENADOR']);
    expect(resolveAllowedRoles('APROVACAO', 'GESTOR')).toEqual(['GESTOR']);

    const now = new Date('2026-12-20T12:00:00.000Z');
    expect(computeDueAt(null, now)).toBeNull();
    expect(computeDueAt(0, now)).toBeNull();
    expect(computeDueAt(24, now)?.toISOString()).toBe('2026-12-21T12:00:00.000Z');
  });
});

describe('WorkflowTemplate schemas (Fase 4.1)', () => {
  it('aceita template válido com defaults e estágios configurados', () => {
    const parsed = createWorkflowTemplateSchema.parse({
      nome: 'Fluxo Padrão',
      stages: [
        { stage: 'VERIFICACAO', slaHours: 24, requiredRole: 'COORDENADOR' },
        { stage: 'APROVACAO', mode: 'PARALELO', requiredRole: 'GESTOR' },
        { stage: 'CLIENTE', isOptional: true },
      ],
    });
    expect(parsed.nome).toBe('Fluxo Padrão');
    expect(parsed.stages[0].mode).toBe('SEQUENCIAL');
    expect(parsed.stages[0].isOptional).toBe(false);
    expect(parsed.stages[1].mode).toBe('PARALELO');
    expect(parsed.stages[2].isOptional).toBe(true);
  });

  it('rejeita payloads inválidos', () => {
    expect(() =>
      createWorkflowTemplateSchema.parse({ nome: '', stages: [{ stage: 'VERIFICACAO' }] })
    ).toThrow();
    expect(() => createWorkflowTemplateSchema.parse({ nome: 'X', stages: [] })).toThrow();
    expect(() =>
      createWorkflowTemplateSchema.parse({
        nome: 'X',
        stages: [{ stage: 'APROVACAO' }],
      })
    ).toThrow();
    expect(() =>
      createWorkflowTemplateSchema.parse({
        nome: 'X',
        stages: [
          { stage: 'VERIFICACAO' },
          { stage: 'APROVACAO', requiredRole: 'ENGENHEIRO' },
        ],
      })
    ).toThrow();
    expect(() =>
      workflowTemplateStageSchema.parse({
        stage: 'CLIENTE',
        requiredRole: 'GESTOR',
      })
    ).toThrow();
    expect(() =>
      workflowTemplateStageSchema.parse({ stage: 'VERIFICACAO', slaHours: 0 })
    ).toThrow();
    expect(() =>
      updateWorkflowTemplateSchema.parse({ stages: [{ stage: 'CLIENTE' }] })
    ).toThrow();
  });
});
