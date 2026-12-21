import { base64UrlToBytes } from './base64';
import { bodyOf } from './gmailBody';
import { GmailErrorKind } from './GmailErrorKind';
import { headerOf, isInline, leafParts, parseAddress, usableTypeOf } from './gmailParts';
import type { GmailPart, GmailPartBody } from './gmailParts';
import type { GmailRequests } from './gmailRequest';
import { GmailSendError } from './GmailSendError';
import type { FailedAttachment, ReceivedAttachment, ReceivedMessage } from './readerTypes';
import { isSenderVerified } from './senderAuth';

const FORBIDDEN = 403;
const TOO_MANY_REQUESTS = 429;
const MS_PER_SECOND = 1000;
const SLOWEST_BYTES_PER_SECOND = 50_000;

interface GmailMessage {
  internalDate: string;
  payload: GmailPart;
}

interface Downloads {
  attachments: readonly ReceivedAttachment[];
  failedAttachments: readonly FailedAttachment[];
}

export function unreadable(): GmailSendError {
  return new GmailSendError(GmailErrorKind.Network, 'Gmail could not be read; try again');
}

export function present<T>(value: T | undefined): T {
  if (value === undefined) {
    throw unreadable();
  }
  return value;
}

export function concernsOneMail(error: unknown): error is GmailSendError {
  if (!(error instanceof GmailSendError)) {
    return false;
  }
  if (error.kind === GmailErrorKind.Network) {
    return true;
  }
  const refusesAll = error.status === FORBIDDEN || error.status === TOO_MANY_REQUESTS;
  return error.kind === GmailErrorKind.Rejected && !refusesAll;
}

function decode(data: string): Uint8Array {
  try {
    return base64UrlToBytes(data);
  } catch {
    throw unreadable();
  }
}

async function bytesOf(requests: GmailRequests, messageId: string, body?: GmailPartBody): Promise<Uint8Array> {
  if (body?.attachmentId === undefined) {
    return decode(present(body?.data));
  }
  const path = `/messages/${messageId}/attachments/${encodeURIComponent(body.attachmentId)}`;
  const extraTimeoutMs = ((body.size ?? 0) / SLOWEST_BYTES_PER_SECOND) * MS_PER_SECOND;
  return decode(present((await requests.get<GmailPartBody>(path, extraTimeoutMs)).data));
}

async function bytesOrNull(
  requests: GmailRequests,
  messageId: string,
  body?: GmailPartBody,
): Promise<Uint8Array | null> {
  try {
    return await bytesOf(requests, messageId, body);
  } catch (error) {
    if (concernsOneMail(error)) {
      return null;
    }
    throw error;
  }
}

async function downloadsOf(requests: GmailRequests, messageId: string, payload: GmailPart): Promise<Downloads> {
  const attachments: ReceivedAttachment[] = [];
  const failedAttachments: FailedAttachment[] = [];
  for (const part of leafParts(payload)) {
    const contentType = usableTypeOf(part);
    if (contentType !== undefined) {
      const file = { partId: part.partId ?? '', filename: part.filename ?? '', contentType, inline: isInline(part) };
      const bytes = await bytesOrNull(requests, messageId, part.body);
      if (bytes === null) {
        failedAttachments.push(file);
      } else {
        attachments.push({ ...file, bytes });
      }
    }
  }
  return { attachments, failedAttachments };
}

export async function receivedMessage(requests: GmailRequests, id: string): Promise<ReceivedMessage> {
  const message = await requests.get<GmailMessage>(`/messages/${id}?format=full`);
  const payload = present(message.payload);
  const receivedAt = new Date(Number(present(message.internalDate)));
  const { attachments, failedAttachments } = await downloadsOf(requests, id, payload);
  const { text, html } = await bodyOf(payload, (part) => bytesOrNull(requests, id, part.body));
  const sender = parseAddress(headerOf(payload, 'from'));
  return {
    id,
    sender,
    senderVerified: isSenderVerified(payload.headers ?? [], sender.email),
    subject: headerOf(payload, 'subject'),
    receivedAt,
    attachments,
    failedAttachments,
    hasUsableAttachment: attachments.length + failedAttachments.length > 0,
    text,
    html,
  };
}
