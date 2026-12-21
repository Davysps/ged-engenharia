import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';

// Instância do cliente SQS apontando para a região correta
const sqsClient = new SQSClient({ region: process.env.AWS_REGION || 'us-east-1' });

export interface TransmittalQueueRecipient {
  id: number;
  nome: string;
  email: string | null;
  organizacao: string | null;
  tipo: string;
}

export interface TransmittalQueueItem {
  revisionId: number;
  codigoDocumento: string;
  titulo: string;
  disciplina: string | null;
  versionLabel: string;
  filePath: string;
  fileHash: string;
  format: string | null;
  informationState: string | null;
  suitabilityCode: string | null;
  originalFileName: string | null;
  pageCount: number | null;
  supersededRevisionId: number | null;
  supersededVersionLabel: string | null;
}

export interface TransmittalQueuePayload {
  transmittalId: number;
  contractId: number;
  codigo: string;
  assunto: string;
  mensagem: string | null;
  proposito: string;
  snapshotHash: string | null;
  acknowledgmentDueAt: string | null;
  createdAt: string;
  createdBy: string;
  supersedes: { codigo: string; assunto: string } | null;
  destinatarios: TransmittalQueueRecipient[];
  items: TransmittalQueueItem[];
}

export const sendToTransmittalQueue = async (payload: TransmittalQueuePayload): Promise<void> => {
  if (!process.env.AWS_SQS_TRANSMITTAL_QUEUE_URL) {
    console.warn('[GED-GRD] AVISO: AWS_SQS_TRANSMITTAL_QUEUE_URL não está definida no .env.');
    return;
  }

  const command = new SendMessageCommand({
    QueueUrl: process.env.AWS_SQS_TRANSMITTAL_QUEUE_URL,
    MessageBody: JSON.stringify(payload),
  });

  await sqsClient.send(command);
};

export const sendToOcrQueue = async (documentId: number, revisionId: number, filePath: string): Promise<void> => {
  if (!process.env.AWS_SQS_OCR_QUEUE_URL) {
    console.warn('[GED-OCR] AVISO: AWS_SQS_OCR_QUEUE_URL não está definida no .env.');
    return;
  }

  const command = new SendMessageCommand({
    QueueUrl: process.env.AWS_SQS_OCR_QUEUE_URL,
    // Payload enviado para a fila: o Python precisará do filePath para ler do S3
    MessageBody: JSON.stringify({ documentId, revisionId, filePath }),
  });

  await sqsClient.send(command);
};