import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GmailErrorKind } from './GmailErrorKind';
import { createGmailSender } from './gmailClient';
import { createGmailReader } from './gmailReader';
import { base64Url, filePart, installFakeGmail, mail, readInto, search } from './testing/fakeGmail';
import { installFakeGoogle, installFetch, jsonReply } from './testing/fakeGoogle';
import { failure, message } from './testing/senderFixtures';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('createGmailReader sign-in', () => {
  it('AC-20 with no token yet, asks Google only for the read-only scope and no earlier grants', async () => {
    const google = installFakeGoogle(['read-token']);
    const gmail = installFakeGmail();

    await readInto([], createGmailReader({ clientId: 'client-a' }).read(search));

    expect(gmail.calls[0]?.authorization).toBe('Bearer read-token');
    expect(google.config()).toMatchObject({
      client_id: 'client-a',
      scope: 'https://www.googleapis.com/auth/gmail.readonly',
      include_granted_scopes: false,
    });
  });

  it('AC-20 with reading already allowed, the sender still asks for send only and no earlier grants', async () => {
    const google = installFakeGoogle(['read-token', 'send-token']);
    installFakeGmail();
    await readInto([], createGmailReader({ clientId: 'c' }).read(search));
    const fetchFake = installFetch(jsonReply(200, { id: 'm' }));

    await createGmailSender({ clientId: 'c' }).send(message);

    const init = fetchFake.mock.calls[0]?.[1] as { headers: Record<string, string> };
    expect(google.config()).toMatchObject({
      scope: 'https://www.googleapis.com/auth/gmail.send',
      include_granted_scopes: false,
    });
    expect(init.headers['Authorization']).toBe('Bearer send-token');
  });

  it('AC-20 with a token granted, reads without touching browser storage, IndexedDB or cookies', async () => {
    installFakeGoogle(['secret-token']);
    const gmail = installFakeGmail({ mails: [mail('m1', [])] });
    const write = vi.fn();
    const storage = (): object =>
      new Proxy(
        { setItem: write },
        {
          set: (_target, name, value) => {
            write(name, value);
            return true;
          },
          defineProperty: (_target, name) => {
            write(name);
            return true;
          },
        },
      );
    vi.stubGlobal('localStorage', storage());
    vi.stubGlobal('sessionStorage', storage());
    vi.stubGlobal('indexedDB', { open: write });
    vi.stubGlobal('document', {
      set cookie(value: string) {
        write(value);
      },
    });

    await readInto([], createGmailReader({ clientId: 'c' }).read(search));

    expect(gmail.calls.map(({ authorization }) => authorization)).toEqual([
      'Bearer secret-token',
      'Bearer secret-token',
    ]);
    expect(write).not.toHaveBeenCalled();
  });

  it('AC-18 with a chosen mailbox, hints Google to sign in to it', async () => {
    const google = installFakeGoogle();
    installFakeGmail();

    await readInto([], createGmailReader({ clientId: 'c', mailbox: 'receipts@example.com' }).read(search));

    expect(google.initTokenClient).toHaveBeenCalledWith(
      expect.objectContaining({ login_hint: 'receipts@example.com' }),
    );
  });

  it('AC-18 with another mailbox signed in than the chosen one, names the mailbox really used', async () => {
    installFakeGoogle();
    installFakeGmail({ mailbox: 'other@example.com' });

    const used = await createGmailReader({ clientId: 'c', mailbox: 'receipts@example.com' }).signedInMailbox();

    expect(used).toBe('other@example.com');
  });
});

describe('createGmailReader read', () => {
  it('AC-19 with senders, recipients and a start date, searches only for those', async () => {
    installFakeGoogle();
    const gmail = installFakeGmail();

    await readInto([], createGmailReader({ clientId: 'c' }).read(search));

    expect(gmail.calls).toHaveLength(1);
    expect(gmail.calls[0]?.url.searchParams.get('q')).toBe(
      '{from:billing@supplier.example to:me+receipts@example.com} after:1793836800',
    );
    expect(gmail.calls[0]?.url.searchParams.has('includeSpamTrash')).toBe(false);
  });

  it('AC-19 with nothing to search for, is refused before any sign-in', async () => {
    const google = installFakeGoogle();
    const gmail = installFakeGmail();
    const reader = createGmailReader({ clientId: 'c' });

    const error = await failure(readInto([], reader.read({ ...search, senders: [], recipients: [] })));

    expect(error.kind).toBe(GmailErrorKind.Rejected);
    expect(google.requestAccessToken).not.toHaveBeenCalled();
    expect(gmail.calls).toHaveLength(0);
  });

  it('AC-21 with a message holding a PDF, a JPG and a PNG, gives its details and the exact bytes', async () => {
    const bytes = Uint8Array.from([0xfb, 0xff, 0xfe, 0x00, 0x3e]);
    installFakeGoogle();
    installFakeGmail({
      mails: [
        mail('m1', [
          filePart('1', 'bill.pdf', 'application/pdf'),
          filePart('2', 'IMG_1.JPG', 'application/octet-stream'),
          { ...filePart('3', 'scan.png', 'image/png'), body: { size: 5, data: base64Url(bytes) } },
        ]),
      ],
      files: { 'att-1': base64Url(bytes), 'att-2': base64Url(Uint8Array.of(7)) },
    });

    const received = await readInto([], createGmailReader({ clientId: 'c' }).read(search));

    expect(received).toEqual([
      {
        id: 'm1',
        sender: { name: 'Supplier', email: 'billing@supplier.example' },
        senderVerified: false,
        subject: 'Subject m1',
        receivedAt: new Date(1794000000000),
        hasUsableAttachment: true,
        text: 'hi',
        html: '',
        failedAttachments: [],
        attachments: [
          { partId: '1', filename: 'bill.pdf', contentType: 'application/pdf', inline: false, bytes },
          { partId: '2', filename: 'IMG_1.JPG', contentType: 'image/jpeg', inline: false, bytes: Uint8Array.of(7) },
          { partId: '3', filename: 'scan.png', contentType: 'image/png', inline: false, bytes },
        ],
      },
    ]);
  });

  it('AC-21 with attachments nested in a forwarded message, finds them and marks inline pictures', async () => {
    const logo = {
      ...filePart('1.1', 'logo.png', 'image/png'),
      headers: [{ name: 'content-disposition', value: 'INLINE; filename="logo.png"' }],
    };
    installFakeGoogle();
    installFakeGmail({
      mails: [
        mail('m1', [
          { partId: '1', mimeType: 'message/rfc822', parts: [logo, filePart('1.2', 'bill.pdf', 'application/pdf')] },
        ]),
      ],
    });

    const [received] = await readInto([], createGmailReader({ clientId: 'c' }).read(search));

    expect(received?.attachments.map(({ partId, inline }) => [partId, inline])).toEqual([
      ['1.1', true],
      ['1.2', false],
    ]);
  });

  it('AC-22 with no usable attachment, still gives the message with its subject and date, marked', async () => {
    installFakeGoogle();
    const gmail = installFakeGmail({ mails: [mail('m1', [filePart('1', 'terms.docx', 'application/msword')])] });

    const received = await readInto([], createGmailReader({ clientId: 'c' }).read(search));

    expect(received).toEqual([
      {
        id: 'm1',
        sender: { name: 'Supplier', email: 'billing@supplier.example' },
        senderVerified: false,
        subject: 'Subject m1',
        receivedAt: new Date(1794000000000),
        hasUsableAttachment: false,
        text: 'hi',
        html: '',
        attachments: [],
        failedAttachments: [],
      },
    ]);
    expect(gmail.calls).toHaveLength(2);
  });

  it('AC-22 with an empty PDF only, marks the message and still reads the next one', async () => {
    const empty = { ...filePart('1', 'bill.pdf', 'application/pdf'), body: { size: 0 } };
    installFakeGoogle();
    installFakeGmail({ mails: [mail('m1', [empty]), mail('m2', [])] });

    const received = await readInto([], createGmailReader({ clientId: 'c' }).read(search));

    expect(received.map(({ id, hasUsableAttachment }) => [id, hasUsableAttachment])).toEqual([
      ['m1', false],
      ['m2', false],
    ]);
  });

  it('AC-21 with several pages and an empty one between, reads every message to the last page', async () => {
    const mails = ['m1', 'm2', 'm3'].map((id) => mail(id, []));
    installFakeGoogle();
    const gmail = installFakeGmail({ mails, pages: [['m1', 'm2'], [], ['m3']] });

    const received = await readInto([], createGmailReader({ clientId: 'c' }).read(search));

    const listCalls = gmail.calls.filter(({ url }) => url.pathname.endsWith('/messages'));
    expect(received.map(({ id }) => id)).toEqual(['m1', 'm2', 'm3']);
    expect(listCalls.map(({ url }) => url.searchParams.get('pageToken'))).toEqual([null, '1', '2']);
    expect(new Set(listCalls.map(({ url }) => url.searchParams.get('q'))).size).toBe(1);
  });

  it('AC-19 with 500 senders, searches in several requests and reads a mail found by each only once', async () => {
    const senders = Array.from({ length: 500 }, (_, index) => `billing${index}@supplier.example`);
    installFakeGoogle();
    const gmail = installFakeGmail({ mails: [mail('m1', []), mail('m2', [])] });

    const received = await readInto([], createGmailReader({ clientId: 'c' }).read({ ...search, senders }));

    const listCalls = gmail.calls.filter(({ url }) => url.pathname.endsWith('/messages'));
    expect(received.map(({ id }) => id)).toEqual(['m1', 'm2']);
    expect(listCalls.length).toBeGreaterThan(1);
    expect(gmail.calls).toHaveLength(listCalls.length + 2);
  });

  it('AC-11 with the same mail read twice under new attachment ids, gives the same identity', async () => {
    const identity = async (attachmentId: string): Promise<unknown> => {
      installFakeGoogle();
      installFakeGmail({ mails: [mail('m1', [filePart('1', 'a.pdf', 'application/pdf', attachmentId)])] });
      const received = await readInto([], createGmailReader({ clientId: 'c' }).read(search));
      return received.map(({ id, attachments }) => [id, ...attachments.map(({ partId }) => partId)]);
    };
    const first = await identity('temporary-1');

    const second = await identity('temporary-2');

    expect(first).toEqual([['m1', '1']]);
    expect(second).toEqual(first);
  });
});
