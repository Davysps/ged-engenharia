-- Fase 3 — Document Control 2.0
-- Adiciona: DocumentType, DocumentTypeField, campos ISO 19650 em Revision, check-in/out, formatos

-- Enums
CREATE TYPE "DocumentFormat" AS ENUM ('A0','A1','A2','A3','A4','A1_EQ','OUTRO');
CREATE TYPE "InformationState" AS ENUM ('WIP','SHARED','PUBLISHED','ARCHIVED');
CREATE TYPE "SuitabilityCode" AS ENUM ('S0','S1','S2','S3','S4','S5','S6','S7');

-- DocumentType
CREATE TABLE "DocumentType" (
    "id" SERIAL PRIMARY KEY,
    "contractId" INTEGER NOT NULL,
    "nome" VARCHAR NOT NULL,
    "codigo" VARCHAR NOT NULL,
    "descricao" VARCHAR,
    "numberingPattern" VARCHAR NOT NULL,
    "format" "DocumentFormat" NOT NULL DEFAULT 'A4',
    "metadataSchema" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX "DocumentType_contractId_codigo_key" ON "DocumentType"("contractId","codigo");
CREATE INDEX "DocumentType_contractId_idx" ON "DocumentType"("contractId");
ALTER TABLE "DocumentType" ADD CONSTRAINT "DocumentType_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- DocumentTypeField
CREATE TABLE "DocumentTypeField" (
    "id" SERIAL PRIMARY KEY,
    "documentTypeId" INTEGER NOT NULL,
    "nome" VARCHAR NOT NULL,
    "key" VARCHAR NOT NULL,
    "tipo" VARCHAR NOT NULL,
    "obrigatorio" BOOLEAN NOT NULL DEFAULT false,
    "opcoes" VARCHAR[] NOT NULL DEFAULT '{}',
    "ordem" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX "DocumentTypeField_documentTypeId_idx" ON "DocumentTypeField"("documentTypeId");
ALTER TABLE "DocumentTypeField" ADD CONSTRAINT "DocumentTypeField_documentTypeId_fkey" FOREIGN KEY ("documentTypeId") REFERENCES "DocumentType"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Revision: novos campos (FASE 3)
ALTER TABLE "Revision" ADD COLUMN "informationState" "InformationState" DEFAULT 'WIP';
ALTER TABLE "Revision" ADD COLUMN "suitabilityCode" "SuitabilityCode" DEFAULT 'S1';
ALTER TABLE "Revision" ADD COLUMN "classification" VARCHAR;
ALTER TABLE "Revision" ADD COLUMN "format" "DocumentFormat" DEFAULT 'A4';
ALTER TABLE "Revision" ADD COLUMN "pageCount" INTEGER;
ALTER TABLE "Revision" ADD COLUMN "thumbnailUrl" VARCHAR;
ALTER TABLE "Revision" ADD COLUMN "originalFileName" VARCHAR;
ALTER TABLE "Revision" ADD COLUMN "checkedOutById" INTEGER;
ALTER TABLE "Revision" ADD COLUMN "checkedOutAt" TIMESTAMPTZ;
ALTER TABLE "Revision" ADD COLUMN "convertedFrom" VARCHAR;

-- FK para check-in/out
ALTER TABLE "Revision" ADD CONSTRAINT "Revision_checkedOutById_fkey" FOREIGN KEY ("checkedOutById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;