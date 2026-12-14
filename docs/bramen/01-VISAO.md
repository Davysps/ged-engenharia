# Bramen Docs — Visão e Posicionamento

> **Documento vivo.** Última atualização: 2026-12-14.
> **Como usar:** este é o primeiro documento de contexto do programa. Leia em conjunto com
> [`04-ROADMAP.md`](04-ROADMAP.md) (o que fazer agora) e [`05-DECISOES.md`](05-DECISOES.md)
> (por que decidimos assim). Roadmaps anteriores do repositório são históricos e não valem mais.

---

## 1. Em uma frase

**Bramen Docs é o EDMS/CDE das consultorias de engenharia: cada cliente no seu próprio portal,
cada revisão sob controle, com IA que trabalha junto.**

- **Empresa:** Bramen Tech
- **Produto:** Bramen Docs (nome provisório; decisão registrada em `05-DECISOES.md`)
- **Categoria:** EDMS (Engineering Document Management System) + CDE (Common Data Environment) + portal do cliente
- **Modelo:** SaaS B2B multi-tenant

## 2. Problema

Consultorias de engenharia multidisciplinar gerenciam dezenas de clientes, disciplinas e revisões
ao mesmo tempo. Na prática, o controle ainda vive em:

- planilhas de MDR que ninguém confia;
- pastas compartilhadas sem revisão vigente;
- GRDs montadas manualmente em Word/Excel;
- e-mails com aprovações e comentários dispersos;
- retrabalho por documento obsoleto em obra;
- dificuldade de provar **quem aprovou, quando e qual versão** em pleitos e auditorias.

As plataformas globais resolvem parte disso, mas são caras, pesadas e implantadas em semanas/meses.
As plataformas brasileiras são completas, porém implementation-led, com UX datada e cobrança por usuário.

## 3. Cliente ideal (ICP)

**Consultoria de engenharia brasileira, multidisciplinar, 20–300 pessoas**, que:

- atende vários clientes (indústria, incorporadoras, concessionárias, setor público);
- entrega projetos e documentos técnicos com revisões e GRD;
- sofre com controle documental manual e retrabalho;
- quer parecer mais profissional para o cliente sem montar um departamento de TI.

**Não é o alvo inicial:** megaprojetos EPC com milhares de usuários, donos de ativo em operação,
construtoras puras de campo. Podem vir depois, mas não guiam o MVP.

## 4. Personas

| Persona | Papel no sistema | O que precisa |
|---|---|---|
| **Dono/Gestor da consultoria** | `ORG_ADMIN` | Visão de portfólio, previsibilidade, redução de risco, prova de profissionalismo ao cliente |
| **Controlador de Documentos** | `DOC_CONTROL` (novo) | MDR, GRD, prazos, revisões, importação/exportação, produtividade diária |
| **Coordenador/Engenheiro** | `COORDENADOR` / `ENGENHEIRO` | Revisar, comentar, aprovar sem caçar documento |
| **Planejador** | `PLANEJADOR` | Pacotes de trabalho, progresso, vínculo com documentos |
| **Cliente externo** | `CLIENT_REVIEWER` / `CLIENT_VIEWER` | Receber GRD, revisar, aprovar, baixar — **sem pagar licença** |
| **Financeiro** | `ORG_BILLING` | Assinatura, faturas, limites |

## 5. Proposta de valor

1. **Um lugar para todos os clientes** — a consultoria vê sua carteira; cada cliente vê apenas o seu espaço.
2. **Portal do cliente incluído** — usuários externos ilimitados; o cliente aprova no navegador, sem instalar nada.
3. **Controle documental de engenharia de verdade** — revisão, carimbo, disciplina, MDR, GRD, numeração, prazo, hash e auditoria.
4. **IA que remove trabalho manual** — lê carimbo, monta MDR, compara revisões, consolida comentários e faz pré-flight da GRD.
5. **Implantação em um dia** — importa o MDR existente, usa templates por disciplina e convida o cliente por link.
6. **Preço por cliente ativo** — não penaliza convidar o cliente nem crescer o time interno dentro da faixa.

## 6. North star e métricas

- **North star:** contratos ativos com GRD emitida nos últimos 30 dias.
- **Ativação:** primeira GRD emitida em ≤ 24h após a criação da conta.
- **Produto:** tempo de ciclo de aprovação, first-time-right, GRDs em atraso, documentos parados.
- **Comercial:** MRR, churn, NPS de pilotos, tempo até primeiro valor.

## 7. Hipótese de preço (validar com pilotos)

| Plano | Clientes ativos | Usuários internos | Portal do cliente |
|---|---|---|---|
| Starter | 3 | 10 | Ilimitado |
| Professional | 10 | 30 | Ilimitado |
| Enterprise | Sob medida | Sob medida | Ilimitado |

- Trial de 14 dias.
- Limites configuráveis por plano no banco; nenhum valor fixo no código.
- Valores em reais serão definidos após os pilotos (não bloquear o desenvolvimento).

## 8. Princípios de produto

1. **O documento é a fonte da verdade.** Metadados, revisão, arquivo e aprovação vivem juntos.
2. **Nada é sobrescrito.** Revisão publicada é imutável; cada carimbo é um registro novo.
3. **O cliente é cego para o processo interno.** Ele vê o que foi emitido, não a "roupa suja" do time.
4. **Toda ação crítica é auditável.**
5. **O padrão é seguro.** Tenant isolado por código e por banco (RLS).
6. **A IA propõe; o humano aprova.** Nenhum metadado crítico é gravado sem revisão.
7. **Bonito é funcional.** A interface precisa ser rápida, clara e agradável para uso diário.

## 9. O que o Bramen Docs não é (no MVP)

- Não é ERP financeiro.
- Não é construtora/field management.
- Não é visualizador BIM federado com clash detection.
- Não é um GED genérico de RH/contratos.
- Não é marketplace nem plataforma de plugins.

Esses itens podem entrar no backlog, mas não na fase corrente.
