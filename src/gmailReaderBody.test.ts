import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGmailReader } from './gmailReader';
import type { FakeMail, FakePart } from './testing/fakeGmail';
import { base64Url, filePart, installFakeGmail, readInto, search } from './testing/fakeGmail';
import { installFakeGoogle } from './testing/fakeGoogle';

const alternative = JSON.parse(
  readFileSync(new URL('./fixtures/gmail-alternative-no-pdf.json', import.meta.url), 'utf8'),
) as FakeMail;
const OVER_THE_CAP = 2_000_001;

function single(id: string, payload: FakePart): FakeMail {
  const headers = [{ name: 'From', value: 'Supplier <billing@supplier.example>' }, ...(payload.headers ?? [])];
  return { id, internalDate: '1794000000000', payload: { partId: '', filename: '', ...payload, headers } };
}

function textPart(partId: string, mimeType: string, body: FakePart['body'], headers: FakePart['headers'] = []): FakePart {
  return { partId, mimeType, filename: '', headers, body };
}

async function readOne(): Promise<unknown> {
  const [message] = await readInto([], createGmailReader({ clientId: 'c' }).read(search));
  return { message };
}

beforeEach(() => {
  installFakeGoogle();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createGmailReader read with a mail body', () => {
  it('AC-21 with a real multipart/alternative receipt and no PDF, gives its plain text and HTML decoded', async () => {
    installFakeGmail({ mails: [alternative] });

    const read = await readOne();

    expect(read).toMatchObject({
      message: {
        id: '19b3a7c2d4e5f601',
        hasUsableAttachment: false,
        attachments: [],
        text: 'Receipt from Example Cloud Ltd\r\nAmount paid: €24.00\r\nDate paid: 18 Dec 2026\r\n',
        html: '<html><body><h1>Receipt from Example Cloud Ltd</h1><p>Amount paid: <b>€24.00</b></p></body></html>\r\n',
      },
    });
  });

  it('AC-21 with only a PDF attachment, keeps the attachment and gives an empty text and HTML', async () => {
    const pdfOnly = single('p1', { ...filePart('', 'invoice.pdf', 'application/pdf', 'att-pdf') });
    installFakeGmail({ mails: [pdfOnly], files: { 'att-pdf': base64Url('%PDF') } });

    const read = await readOne();

    expect(read).toMatchObject({
      message: { hasUsableAttachment: true, attachments: [{ filename: 'invoice.pdf' }], text: '', html: '' },
    });
  });

  it('AC-21 with an ISO-8859-1 plain text body, decodes it by its charset', async () => {
    const data = Buffer.from('Total: 12,50 \u00a3 caf\u00e9', 'latin1').toString('base64url');
    const latin = single('l1', textPart('', 'text/plain', { size: 20, data }, [
      { name: 'Content-Type', value: 'text/plain; charset=ISO-8859-1' },
    ]));
    installFakeGmail({ mails: [latin] });

    const read = await readOne();

    expect(read).toMatchObject({ message: { text: 'Total: 12,50 \u00a3 caf\u00e9', html: '' } });
  });

  it('AC-21 with an HTML body Gmail holds as an attachment, downloads it', async () => {
    const big = single('b1', textPart('', 'text/html', { attachmentId: 'att-html', size: 40 }));
    installFakeGmail({ mails: [big], files: { 'att-html': base64Url('<p>big body</p>') } });

    const read = await readOne();

    expect(read).toMatchObject({ message: { html: '<p>big body</p>', attachments: [] } });
  });

  it('AC-21 with an HTML body over the size cap, gives an empty HTML without downloading it', async () => {
    const huge = single('h1', textPart('', 'text/html', { attachmentId: 'att-huge', size: OVER_THE_CAP }));
    const gmail = installFakeGmail({ mails: [huge] });

    const read = await readOne();

    expect(read).toMatchObject({ message: { html: '' } });
    expect(gmail.calls.some(({ url }) => url.pathname.endsWith('/attachments/att-huge'))).toBe(false);
  });

  it('AC-21 with a text file sent as an attachment, does not read it as the body', async () => {
    const notes = single('n1', {
      mimeType: 'multipart/mixed',
      parts: [
        textPart('0', 'text/plain', { size: 4, data: base64Url('body') }),
        { ...filePart('1', 'notes.txt', 'text/plain', 'att-notes'), headers: [
          { name: 'Content-Disposition', value: 'attachment; filename="notes.txt"' },
        ] },
      ],
    });
    installFakeGmail({ mails: [notes] });

    const read = await readOne();

    expect(read).toMatchObject({ message: { text: 'body' } });
  });
});
