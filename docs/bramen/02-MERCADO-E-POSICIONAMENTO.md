# Bramen Docs — Mercado e Posicionamento

> Pesquisa de mercado consolidada em 2026-12-14. Fontes ao final.
> Este documento orienta **o que construir e o que não construir** para diferenciar o Bramen Docs.

---

## 1. Leitura do mercado

O mercado de EDMS de engenharia tem três grupos:

1. **Plataformas globais de megaprojeto** (Oracle Aconex, Autodesk Docs/ACC, Bentley ProjectWise, Asite):
   robustas, auditáveis, multiempresa — e caras/pesadas. Preço típico de SaaS: **US$ 50–250 por usuário/mês**;
   Asite publica CDE a partir de **US$ 70/usuário**. Implantação e treinamento consomem semanas.
2. **EDMS brasileiros de engenharia** (E-CLIC, Construtivo, W3K Greendocs, KeepControl, 29docs como consultoria):
   já entregam GRD, MDR, carimbo, visualizador CAD/BIM, markup, diff de revisões e fluxos customizados.
   O modelo é implementation-led (parceiro/consultoria), com licença enterprise e UX frequentemente datada.
3. **GED/BPM genéricos** (SharePoint, Pipefy, DMS corporativos): baratos e conhecidos, mas não entendem
   disciplina, revisão, GRD, carimbo, MDR nem o fluxo de aprovação de engenharia.

**Conclusão:** a demanda por controle documental é comprovada; a brecha não é "ter mais features que o Aconex".
É **entregar o essencial de engenharia com onboarding de 1 dia, portal do cliente incluído, preço por cliente
ativo e IA aplicada** — algo que nem os globais (caros/pesados) nem os brasileiros (implementation-led) fazem bem.

## 2. Concorrentes e brechas

| Player | Foco | Forças | Brecha para o Bramen Docs |
|---|---|---|---|
| **Oracle Aconex** | Megaprojetos multiempresa | Transmittals formais, correspondência, auditoria, robustez | Preço por usuário, implantação longa, complexidade para consultoria média |
| **Autodesk Docs / ACC (ex-BIM 360)** | Ecossistema CAD/BIM, CDE ISO 19650 | Integração Revit/CAD, viewer, padrão CDE | Lock-in, custo por assento, rotina brasileira (GRD/carimbo/MDR) não é o centro |
| **Bentley ProjectWise** | Infraestrutura/EPC, WIP de projeto | Integração Bentley, worksharing | Complexo, caro, voltado a grandes projetos |
| **Asite** | CDE ISO 19650 multi-party | Processos formais, auditoria | Setup pesado, preço por usuário, pouca adaptação ao Brasil |
| **Accruent Meridian / RedEye** | Dono de ativo / ciclo de vida | EDMS robusto, busca, auditoria | Foco em owner/operação, não na consultoria multi-cliente |
| **E-CLIC** | Engenharia brasileira | Viewer CAD/BIM, markup, diff, GRD, checklists, temporalidade, BCF, assinatura | UI/experiência datada, implantação tradicional, sem IA/portal self-service |
| **Construtivo** | GED + planejamento, Brasil | Integração com planejamento, visualizador com IA, app de campo | Proposta ampla/pesada, implantação assistida |
| **W3K Greendocs** | GED + BPM, Brasil | Fluxos customizados, viewer CAD, markup, GRD | Implementação via parceiro, não self-service |
| **SharePoint / Pipefy** | GED/BPM genérico | Baratos, difundidos | Não conhecem engenharia: revisão, disciplina, GRD, carimbo, MDR |

## 3. Diferenciais que o roadmap persegue

| # | Diferencial | Fase | Por que importa |
|---|---|---|---|
| D1 | **Multi-cliente nativo para a consultoria** (carteira de clientes/projetos/contratos) | 1 | É o modelo de negócio: vender o mesmo GED para cada consultoria |
| D2 | **Portal do cliente incluído e ilimitado** | 1, 4, 6 | Cliente aprova no navegador; consultoria não paga por assento externo |
| D3 | **Brasil-first**: GRD com acknowledgment, carimbo, MDR, A0–A4/A1 equivalente, ART/CREA, ICP-Brasil ready, LGPD | 3, 4 | Rotina real da engenharia brasileira, ignorada pelos globais |
| D4 | **IA documental**: extração de carimbo, MDR inteligente, diff de revisões, consolidação de comentários, pré-flight de GRD, assistente com citações | 5 | Remove trabalho manual caro e é difícil de copiar sem os dados/processos |
| D5 | **Onboarding em 1 dia**: importar MDR, templates por disciplina, numeração configurável, convite por link | 1, 3, 6 | Ataca a dor de implantação dos concorrentes |
| D6 | **UX premium**: command palette, viewer workstation, dark mode, PWA, dashboards acionáveis | 2, 3, 6 | Engenheiro precisa querer usar; planilha não é o inimigo, a UI ruim é |
| D7 | **Preço por cliente ativo** | 8 | Previsível para a consultoria e alinhado ao valor (clientes atendidos) |
| D8 | **Rastreabilidade para pleitos/auditoria**: hash, snapshot imutável de GRD, audit log append-only, QR de revisão vigente | 3, 4, 6 | Defende a consultoria em disputas e auditorias |

## 4. Padrões e normas que geram diferenciação real

- **ISO 19650 (CDE):** estados WIP → Shared → Published → Archive; cada informação tem identificador único,
  revisão, status/suitability e classificação; transições registram usuário e data.
- **Decreto 10.306/2020:** implantação gradual de BIM em obras e serviços de engenharia da administração
  pública federal — aumenta a exigência de ambientes organizados de informação.
- **MP 2.200-2/2001 / ICP-Brasil:** assinatura digital com validade jurídica; docs do CREA/CONFEA e ARTs
  podem ser assinados com certificado ICP-Brasil.
- **ABNT NBR / disciplinas:** codificação e nomenclatura variam por cliente; o sistema precisa ser configurável.
- **LGPD:** tratamento de dados, DPA, retenção, exportação/exclusão, cuidado com envio de documentos a provedores de IA.

## 5. Benchmark de preço

| Referência | Preço publicado/estimado | Observação |
|---|---|---|
| EDMS SaaS global | US$ 50–250/usuário/mês | Faixa de mercado para Aconex e similares (pathnovo, 2026) |
| Asite CDE | a partir de US$ 70/usuário | Preço publicado (pelles.ai, 2026) |
| Accruent RedEye | US$ 1.333–6.666/mês (12 meses mínimos) | Planos Basic/Advanced/Enterprise (Accruent, 2026) |
| DMS genérico em nuvem | €10–40/usuário/mês | Não atende engenharia |
| **Bramen Docs (hipótese)** | **por cliente ativo + faixa de usuários** | Portal do cliente ilimitado; validar com pilotos |

## 6. Posicionamento e discurso comercial

**Frase:** *"O controle documental das consultorias de engenharia: cada cliente no seu portal, cada
revisão sob controle, com IA que trabalha junto."*

**Elevator pitch:** "O Bramen Docs é um GED de engenharia feito para consultorias que atendem vários clientes.
Você importa seu MDR, convida o cliente por link e emite a primeira GRD no mesmo dia. O cliente aprova no
navegador, sem pagar assento. A IA lê o carimbo, compara revisões e faz o pré-flight da GRD antes de você emitir."

**Objeções e resposta:**
- *"Já uso Aconex/ProjectWise"* → "Perfeito para megaprojeto; o Bramen Docs é para a sua carteira de clientes
  recorrente, onde você precisa velocidade e custo previsível."
- *"Já uso E-CLIC/Construtivo"* → "Eles têm profundidade; nós entregamos a mesma rotina (GRD, MDR, revisão)
  com onboarding de 1 dia, portal do cliente incluído e IA que reduz trabalho manual."
- *"Meu cliente não vai usar sistema"* → "Ele recebe um link, aprova no navegador e não paga licença.
  Sem instalação e sem treinamento longo."
- *"IA em documento de engenharia é confiável?"* → "A IA propõe e cita a fonte; o engenheiro aprova.
  Nada crítico é gravado sem revisão humana."

## 7. Fontes consultadas (2026-12-14)

- 29docs — Comparativo de EDMS para engenharia (ProjectWise, Meridian, Aconex, COMOS, GreenDocs etc.):
  https://29docs.com/plataformas/comparativo-edms/
- E-CLIC — Gestão de Projetos de Engenharia / funcionalidades:
  https://e-clic.net/solucoes/engenharia/ e https://e-clic.net/en/functions/
- Construtivo — Gestão de documentação técnica:
  https://construtivo.com/o-que-fazemos/gestao-de-documentacao-tecnica/
- W3K — EDMS / Greendocs:
  https://w3k.com.br/edms/ e https://29docs.com/plataformas/greendocs/
- Pathnovo — Engineering Document Management Software 2026 (faixa de preço e camada de IA):
  https://pathnovo.com/blog/engineering-document-management-software-2026-guide
- Pelles — Construction Document Management Software Prices (Asite, Aconex):
  https://www.pelles.ai/blog/10-best-construction-document-management-software-tools
- UK BIM Framework — ISO 19650 Guidance Part 2 (estados e códigos de status):
  https://ukbimframework.org/wp-content/uploads/2020/05/ISO19650-2Edition4.pdf
- AecoVault — O que a ISO 19650 exige de um CDE, cláusula por cláusula:
  https://aecovault.ai/blog/what-iso-19650-actually-requires-of-a-common-data-environment-clause-by-clause
- Planalto — Decreto 10.306/2020 (BIM em obras públicas):
  https://www.planalto.gov.br/ccivil_03/_ato2019-2022/2020/decreto/d10306.htm
- Gov.br — Certificação digital ICP-Brasil (validade jurídica):
  https://www.gov.br/iti/pt-br/acesso-a-informacao/perguntas-frequentes/certificacao-digital
