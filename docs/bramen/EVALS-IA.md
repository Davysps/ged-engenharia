# Evals da Inteligência Bramen (Fase 5)

> Documento vivo de avaliação da IA do Bramen Docs. Define o conjunto dourado, as métricas,
> as metas mínimas de acurácia e o procedimento de regressão a cada mudança de prompt, modelo ou
> provedor. Decisões: `05-DECISOES.md` (DEC-030 a DEC-033). Plano: `FASE-5-PLAN.md`.

## 1. Princípios

1. **Sem treino com dados do cliente.** Nenhum texto de contrato é usado para fine-tuning; prompts
   são versionados no código e o contexto é sempre limitado ao tenant da requisição.
2. **Decisão crítica é determinística.** `ready` do pré-flight de GRD, diff de linhas, estatísticas
   do MDR, consultas do copilot e montagem da resposta textual são calculados no servidor. O modelo
   só resume, classifica ou sugere.
3. **Saída validada.** Toda resposta do provedor passa por JSON Schema + parser que descarta
   citações/códigos/índices desconhecidos e rejeita payload inválido (`502`).
4. **Custo e latência são parte da avaliação.** Toda chamada registra tokens, custo e latência em
   `AiUsageLog`, permitindo comparar provedores/modelos/prompts por custo e acurácia.
5. **Regressão obrigatória.** Qualquer alteração de prompt, modelo, provedor ou parser roda os
   testes automatizados e a checklist de evals manuais antes do merge.

## 2. Conjunto dourado (golden set)

O conjunto dourado é curado a partir de contratos reais **anonimizados** (substituição de nomes,
números de projeto e clientes) e mantido fora do repositório (dados de cliente não entram no Git).
Cada caso tem entrada + gabarito revisado por um especialista de Document Control.

| Tarefa | Feature | Unidade de avaliação | Tamanho mínimo inicial |
|---|---|---|---|
| Extração de carimbo/legenda (5.2) | `stamp.extract` | revisão com OCR + campos canônicos esperados | 50 revisões (≥ 5 disciplinas) |
| Busca semântica (5.3) | embeddings | consulta + revisão/trecho relevante | 30 consultas |
| Assistente RAG (5.3) | `rag.answer` | pergunta + resposta esperada + fontes obrigatórias | 30 perguntas |
| MDR inteligente (5.4) | `mdr.analyze` | contrato + inconsistências esperadas | 10 contratos |
| Resumo de diferenças (5.4) | `diff.summary` | par R0/R1 + mudanças materiais esperadas | 25 pares |
| Pré-flight de GRD (5.4) | `grd.preflight` | lote + checks determinísticos esperados | 30 lotes |
| Consolidação de comentários (5.4) | `comments.consolidate` | revisão + temas/ações esperados | 25 revisões |
| Copilot do portfólio (5.4) | `copilot.classify` | pergunta + intent/parâmetros esperados | 60 perguntas (inclui 15 fora do catálogo) |

## 3. Métricas e metas de acurácia

### 3.1 Extração de carimbo/legenda (campos-chave)
- **Acurácia exata por campo** (após normalização de data `YYYY-MM-DD` e caixa/trim):
  `codigoDocumento` ≥ **98%**, `titulo` ≥ **90%**, `disciplina` ≥ **90%**, `revisao` ≥ **95%**,
  `dataEmissao` ≥ **90%**, `emissor` ≥ **85%**, `projectNumber`/`escala`/`folha` ≥ **80%**.
- **Precisão de sugestões aceitas:** ≥ **95%** (campos aceitos sem edição humana / total aceito) e
  **taxa de edição humana** ≤ **15%** dos campos propostos.
- **Cobertura:** ≥ **85%** das revisões com ao menos 5 campos propostos; **0** alterações
  automáticas sem aceite humano (garantido por teste).

### 3.2 Busca semântica e RAG
- **Recall@5** ≥ **85%** (trecho relevante entre os 5 primeiros hits).
- **MRR** ≥ **0,75**.
- **Fidelidade da resposta RAG:** ≥ **95%** das afirmações factuais ancoradas em citação válida;
  **0** citações fora das fontes enviadas (garantido pelo parser).
- **Taxa de "não encontrado"** correta ≥ **90%** (sem fontes acima do limiar não chama o modelo).

### 3.3 MDR, diff, pré-flight, comentários e copilot
- **MDR:** ≥ **90%** das inconsistências materiais do gabarito cobertas; **0** issues com código
  inexistente no snapshot (descarte garantido pelo parser).
- **Resumo de diferenças:** ≥ **90%** das mudanças materiais (ADDED/REMOVED/MODIFIED/IMPACT)
  listadas; **0** linhas citadas que não existam no diff (validação humana sobre o gabarito).
- **Pré-flight de GRD:** **100%** de concordância dos checks determinísticos com o gatekeeper real
  (teste de integração) e **0** casos em que `ready` divirja de `errorCount === 0`.
- **Consolidação de comentários:** ≥ **90%** de cobertura dos comentários-fonte em algum grupo;
  **0** grupos com `approvalId` fora dos carimbos reais (descarte garantido pelo parser).
- **Copilot:** ≥ **95%** de acerto de intent/parâmetros no conjunto dourado; **100%** das perguntas
  fora do catálogo recusadas com `422 AI_COPILOT_UNSUPPORTED_QUERY`; **0** vazamento de contratos
  fora da membership do usuário (testes cross-tenant + RLS).

### 3.4 Transversais (gate da fase)
- **Não-vazamento cross-tenant:** 100% dos testes negativos bloqueando leitura/escrita entre
  organizações/contratos e ausência de dados de outro tenant nos prompts/respostas.
- **Degradação sem chave:** 100% das rotas retornam `503 AI_NOT_CONFIGURED` sem chamar o provedor e
  registram `AiUsageLog` `BLOCKED`.
- **Orçamento:** 100% das chamadas acima do teto mensal retornam `429 AI_BUDGET_EXCEEDED` antes do
  provedor.
- **Custo:** custo médio por chamada monitorado em `AiUsageLog`; alerta quando o custo mensal por
  contrato ultrapassar 80% do cap.
- **Respostas inválidas:** 100% dos payloads fora do schema retornam `502` tipado
  (`AI_INSIGHTS_INVALID_RESPONSE`, `AI_RAG_INVALID_RESPONSE`, `AI_EXTRACTION_INVALID_RESPONSE`).

## 4. Procedimento de execução

1. **Automático (CI, a cada PR):** `npx vitest run` cobre os contratos determinísticos e as
   garantias de segurança com um servidor HTTP local que simula o provedor real (sem mocks de
   funcionalidade):
   - `tests/unit/aiInsights.test.ts` e `aiInsightsController.test.ts`;
   - `tests/integration/ai_insights.test.ts` (MDR, diff, pré-flight, comentários e copilot com
     RBAC, cross-tenant, respostas inválidas, degradação sem chave e orçamento);
   - `tests/integration/ai_extraction.test.ts`, `tests/integration/ai_semantic.test.ts` e
     `tests/integration/ai_gateway.test.ts`.
2. **Manual (antes de release da fase e ao trocar modelo/prompt):** executar o conjunto dourado
   contra o provedor configurado (Gemini padrão; OpenAI como comparação), registrar por tarefa:
   acurácia, cobertura, custo médio e latência p95. O resultado é anexado à revisão da fase.
3. **Critério de aceite:** todas as metas da seção 3 atingidas ou desvio justificado e registrado em
   `05-DECISOES.md`; nenhuma regressão de segurança (cross-tenant, degradação, orçamento).

## 5. Casos de smoke automatizados (evidência no CI)

| Tarefa | Caso (fixture real no banco de teste) | Esperado verificado |
|---|---|---|
| MDR | contrato com 3 documentos (1 aprovado, 1 em revisão com carimbo pendente, 1 sem revisão) + issue com código inventado | `documentsAnalyzed=3`, `stats.withoutRevision=1`, `pendingApproval=1`, issue alucinada descartada (`ignoredIssues=1`) |
| Diff | R0 `Linha 1/2/3` → R1 `Linha 1/2 alterada/3/4` | diff `added=2, removed=1, unchanged=2`; prompt só com linhas alteradas |
| Pré-flight | lote com revisão não aprovada, sem OCR, já emitida, GRD já substituída, prazo vencido e sem destinatários | checks `REVISION_NOT_APPROVED`, `PENDING_APPROVAL`, `NO_OCR_TEXT`, `REVISION_ALREADY_EMITTED`, `TRANSMITTAL_ALREADY_SUPERSEDED`, `INVALID_DUE_AT`, `NO_RECIPIENTS`; `ready=false` |
| Pré-flight | lote válido com destinatários e prazo futuro | `ready=true`, `errorCount=0`, aviso de emissão prévia quando existir |
| Comentários | 2 carimbos com comentários + grupo citando `approvalId` inexistente | grupo sem fonte descartado (`ignoredCitations=2`), grupo válido com IDs reais |
| Copilot | 4 intents no catálogo + pergunta fora do catálogo + `contractId` de contrato sem membership | respostas determinísticas com contagens só dos contratos acessíveis; `422 AI_COPILOT_UNSUPPORTED_QUERY`; `403 AI_COPILOT_FORBIDDEN` sem vazar dados |
| Extração | carimbo com campos válidos, data `DD/MM/YYYY`, chave desconhecida e revisão sem OCR | normalização de data, chave ignorada, `422 AI_EXTRACTION_NO_TEXT` |
| RAG | pergunta com fontes do contrato A e citação de índice fora do intervalo | citação descartada; nenhum trecho do contrato B no prompt/resposta |

## 6. Status atual (2026-12-22)

- Fase 5 mergeada na `main` em 2026-12-22 (`7485e6c`) após aprovação explícita e gate atendido.
- Evals automáticas: verdes na suíte backend completa (49 arquivos / 391 testes), com cobertura
  5.4 de 97,6% statements e 98,9% linhas nos arquivos novos/alterados.
- Evals manuais sobre conjunto dourado real: **pendente de curadoria com contratos anonimizados**
  (fora do escopo de código desta fase; as metas e o procedimento acima são o compromisso de
  avaliação para o piloto). Nenhum dado de cliente foi usado em treinamento.
