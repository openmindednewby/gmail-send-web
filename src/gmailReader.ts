import { base64UrlToBytes } from './base64';
import { GmailErrorKind } from './GmailErrorKind';
import { headerOf, isInline, leafParts, parseAddress, usableTypeOf } from './gmailParts';
import type { GmailPart, GmailPartBody } from './gmailParts';
import { gmailQuery } from './gmailQuery';
import { GmailRequests } from './gmailRequest';
import { GmailSendError } from './GmailSendError';
import { createTokenSource } from './GoogleTokenSource';
import type { GoogleSignInOptions } from './GoogleTokenSource';
import type { GmailSearch, ReceivedAttachment, ReceivedMessage } from './readerTypes';

const GMAIL_READ_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const PAGE_SIZE = '100';

export interface GmailReaderOptions extends GoogleSignInOptions {
  mailbox?: string;
  requestTimeoutMs?: number;
}

export interface GmailReader {
  prepare: () => Promise<void>;
  signedInMailbox: () => Promise<string>;
  read: (search: GmailSearch) => AsyncGenerator<ReceivedMessage, void, undefined>;
}

interface MessagePage {
  messages: readonly { id: string }[];
  nextPageToken: string;
}

interface GmailMessage {
  internalDate: string;
  payload: GmailPart;
}

function unreadable(): GmailSendError {
  return new GmailSendError(GmailErrorKind.Network, 'Gmail could not be read; try again');
}

function present<T>(value: T | undefined): T {
  if (value === undefined) {
    throw unreadable();
  }
  return value;
}

function decode(data: string): Uint8Array {
  try {
    return base64UrlToBytes(data);
  } catch {
    throw unreadable();
  }
}

async function* messageIds(requests: GmailRequests, query: string): AsyncGenerator<string, void, undefined> {
  let pageToken: string | undefined;
  do {
    const parameters = new URLSearchParams({ q: query, maxResults: PAGE_SIZE });
    if (pageToken !== undefined) {
      parameters.set('pageToken', pageToken);
    }
    const page = await requests.get<MessagePage>(`/messages?${parameters.toString()}`);
    yield* (page.messages ?? []).map(({ id }) => id);
    pageToken = page.nextPageToken;
  } while (pageToken !== undefined);
}

async function bytesOf(requests: GmailRequests, messageId: string, body?: GmailPartBody): Promise<Uint8Array> {
  if (body?.attachmentId === undefined) {
    return decode(present(body?.data));
  }
  const path = `/messages/${messageId}/attachments/${encodeURIComponent(body.attachmentId)}`;
  return decode(present((await requests.get<GmailPartBody>(path)).data));
}

async function attachmentsOf(
  requests: GmailRequests,
  messageId: string,
  payload: GmailPart,
): Promise<ReceivedAttachment[]> {
  const attachments: ReceivedAttachment[] = [];
  for (const part of leafParts(payload)) {
    const contentType = usableTypeOf(part);
    if (contentType !== undefined) {
      const bytes = await bytesOf(requests, messageId, part.body);
      attachments.push({
        partId: part.partId ?? '',
        filename: part.filename ?? '',
        contentType,
        inline: isInline(part),
        bytes,
      });
    }
  }
  return attachments;
}

async function receivedMessage(requests: GmailRequests, id: string): Promise<ReceivedMessage> {
  const message = await requests.get<GmailMessage>(`/messages/${id}?format=full`);
  const payload = present(message.payload);
  const receivedAt = new Date(Number(present(message.internalDate)));
  const attachments = await attachmentsOf(requests, id, payload);
  return {
    id,
    sender: parseAddress(headerOf(payload, 'from')),
    subject: headerOf(payload, 'subject'),
    receivedAt,
    attachments,
    hasUsableAttachment: attachments.length > 0,
  };
}

/** Creates a reader that signs in with only the gmail.readonly scope and keeps its token in memory. */
export function createGmailReader(options: GmailReaderOptions): GmailReader {
  const tokens = createTokenSource(options, { scope: GMAIL_READ_SCOPE, loginHint: options.mailbox });
  const requests = new GmailRequests(
    {
      getToken: (): Promise<string> => tokens.getToken(),
      forgetToken: (): void => tokens.forget(),
      requestTimeoutMs: options.requestTimeoutMs,
    },
    { noAnswer: unreadable, refused: 'Gmail refused to be read' },
  );
  return {
    prepare: (): Promise<void> => tokens.prepare(),
    signedInMailbox: async (): Promise<string> => {
      const profile = await requests.get<{ emailAddress: string }>('/profile');
      return present(profile.emailAddress);
    },
    read: async function* (search): AsyncGenerator<ReceivedMessage, void, undefined> {
      for await (const id of messageIds(requests, gmailQuery(search))) {
        yield await receivedMessage(requests, id);
      }
    },
  };
}
