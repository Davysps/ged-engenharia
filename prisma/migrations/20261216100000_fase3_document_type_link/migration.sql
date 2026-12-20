-- Fase 3.3 — Vincula Document ao DocumentType (numeração + metadados dinâmicos).
-- DocumentType em uso não pode ser removido (ON DELETE RESTRICT).

ALTER TABLE "Document" ADD COLUMN "documentTypeId" INTEGER;

CREATE INDEX "Document_documentTypeId_idx" ON "Document"("documentTypeId");

ALTER TABLE "Document" ADD CONSTRAINT "Document_documentTypeId_fkey"
  FOREIGN KEY ("documentTypeId") REFERENCES "DocumentType"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
