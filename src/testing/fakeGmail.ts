import { vi } from 'vitest';
import type { GmailSearch, ReceivedMessage } from '../readerTypes';
import { jsonReply } from './fakeGoogle';

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';

export interface FakePart {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { attachmentId?: string; size?: number; data?: string };
  parts?: FakePart[];
}

export interface FakeMail {
  id: string;
  internalDate?: string;
  payload: FakePart;
}

export interface FakeGmail {
  pages: string[][];
  mails: FakeMail[];
  files: Record<string, string>;
  mailbox: string;
  replyTo: Record<string, () => unknown>;
  calls: { url: URL; authorization: string }[];
}

export const search: GmailSearch = {
  senders: ['billing@supplier.example'],
  recipients: ['me+receipts@example.com'],
  since: new Date('2026-11-05T00:00:00Z'),
};

export function base64Url(content: string | Uint8Array): string {
  return Buffer.from(content).toString('base64url');
}

export function filePart(
  partId: string,
  filename: string,
  mimeType: string,
  attachmentId = `att-${partId}`,
  size = 3,
): FakePart {
  return { partId, filename, mimeType, body: { attachmentId, size } };
}

export function mail(id: string, parts: FakePart[]): FakeMail {
  return {
    id,
    internalDate: '1794000000000',
    payload: {
      partId: '',
      mimeType: 'multipart/mixed',
      filename: '',
      headers: [
        { name: 'From', value: 'Supplier <billing@supplier.example>' },
        { name: 'Subject', value: `Subject ${id}` },
      ],
      body: { size: 0 },
      parts: [{ partId: '0', mimeType: 'text/plain', filename: '', body: { size: 2, data: base64Url('hi') } }, ...parts],
    },
  };
}

function answer(gmail: FakeGmail, url: URL): unknown {
  const path = url.href.split('?')[0]?.slice(API.length) ?? '';
  const planned = gmail.replyTo[path];
  if (planned !== undefined) {
    return planned();
  }
  if (path === '/profile') {
    return jsonReply(200, { emailAddress: gmail.mailbox });
  }
  if (path === '/messages') {
    const page = Number(url.searchParams.get('pageToken') ?? '0');
    const messages = gmail.pages[page]?.map((id) => ({ id, threadId: id }));
    const nextPageToken = page + 1 < gmail.pages.length ? String(page + 1) : undefined;
    return jsonReply(200, { messages, nextPageToken, resultSizeEstimate: 0 });
  }
  const attachmentId = /^\/messages\/[^/]+\/attachments\/(.+)$/.exec(path)?.[1];
  if (attachmentId !== undefined) {
    return jsonReply(200, { size: 3, data: gmail.files[attachmentId] ?? base64Url('pdf') });
  }
  const found = gmail.mails.find(({ id }) => path === `/messages/${id}`);
  return found === undefined ? jsonReply(404, { error: { message: `no ${path}` } }) : jsonReply(200, found);
}

export function installFakeGmail(setup: Partial<FakeGmail> = {}): FakeGmail {
  const mails = setup.mails ?? [];
  const gmail: FakeGmail = {
    pages: [mails.map(({ id }) => id)],
    files: {},
    mailbox: 'me@example.com',
    replyTo: {},
    calls: [],
    ...setup,
    mails,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn((address: string, init: { headers: Record<string, string>; signal: AbortSignal }) => {
      const url = new URL(address);
      gmail.calls.push({ url, authorization: init.headers['Authorization'] ?? '' });
      const aborted = new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
      return Promise.race([Promise.resolve().then(() => answer(gmail, url)), aborted]);
    }),
  );
  return gmail;
}

export async function readInto(
  kept: ReceivedMessage[],
  messages: AsyncIterable<ReceivedMessage>,
): Promise<ReceivedMessage[]> {
  for await (const message of messages) {
    kept.push(message);
  }
  return kept;
}
