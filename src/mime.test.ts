import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { GmailErrorKind } from './GmailErrorKind';
import { GmailSendError } from './GmailSendError';
import type { MailMessage } from './mailTypes';
import { buildMimeMessage } from './mime';

const MAX_LINE = 76;
const base: MailMessage = {
  from: { email: 'me@example.com' },
  to: [{ email: 'client@example.com' }],
  subject: 'Invoice',
  body: 'Hello',
  attachments: [],
};

function unfoldedHeaders(mime: string): string[] {
  const head = mime.split('\r\n\r\n')[0] ?? '';
  return head.replace(/\r\n /g, ' ').split('\r\n');
}

function header(mime: string, name: string): string {
  const line = unfoldedHeaders(mime).find((candidate) => candidate.startsWith(`${name}: `));
  return line === undefined ? '' : line.slice(name.length + 2);
}

function decodeWords(value: string): string {
  return value
    .replace(/\?= =\?/g, '?==?')
    .replace(/=\?UTF-8\?B\?([^?]+)\?=/g, (_match, data: string) => `\u0000${data}\u0000`)
    .split('\u0000')
    .map((piece, index) => (index % 2 === 1 ? Buffer.from(piece, 'base64') : Buffer.from(piece, 'utf8')))
    .reduce((all, piece) => Buffer.concat([all, piece]), Buffer.alloc(0))
    .toString('utf8');
}

function parts(mime: string): string[] {
  const boundary = /boundary="([^"]+)"/.exec(mime)?.[1] ?? '';
  return mime.split(`--${boundary}`).slice(1, -1);
}

function partBody(part: string): Buffer {
  const encoded = part.split('\r\n\r\n')[1] ?? '';
  return Buffer.from(encoded.replace(/\r\n/g, ''), 'base64');
}

function thrownBy(action: () => unknown): GmailSendError {
  try {
    action();
  } catch (error) {
    return error as GmailSendError;
  }
  throw new Error('expected a throw');
}

describe('buildMimeMessage subject', () => {
  it('with a Greek subject, decodes back to the same text', () => {
    const subject = 'Τιμολόγιο 2026-001 για τον Οκτώβριο, ποσό €1.234,50';

    const mime = buildMimeMessage({ ...base, subject });

    expect(header(mime, 'Subject')).toMatch(/^=\?UTF-8\?B\?/);
    expect(decodeWords(header(mime, 'Subject'))).toBe(subject);
  });

  it('with a long Greek subject, keeps every encoded word to 75 chars and every line to 76', () => {
    const subject = 'Τιμολόγιο'.repeat(20);

    const mime = buildMimeMessage({ ...base, subject });

    const words = header(mime, 'Subject').split(' ');
    const lines = mime.split('\r\n\r\n')[0]?.split('\r\n') ?? [];
    expect(words.length).toBeGreaterThan(1);
    expect(words.every((word) => word.length <= 75)).toBe(true);
    expect(lines.every((line) => line.length <= MAX_LINE)).toBe(true);
  });

  it('with characters of mixed width, never splits one across two encoded words', () => {
    const subject = 'α€😀'.repeat(30);

    const mime = buildMimeMessage({ ...base, subject });

    const decodedWords = header(mime, 'Subject').split(' ').map(decodeWords);
    expect(decodedWords.join('')).toBe(subject);
    expect(decodedWords.some((word) => word.includes('�'))).toBe(false);
  });

  it('with a short ASCII subject, leaves it readable', () => {
    const mime = buildMimeMessage({ ...base, subject: 'Invoice 2026-001' });

    expect(header(mime, 'Subject')).toBe('Invoice 2026-001');
  });

  it('with a line break in the subject, cannot add a header', () => {
    const mime = buildMimeMessage({ ...base, subject: 'Hi\r\nBcc: evil@example.com' });

    expect(unfoldedHeaders(mime).some((line) => line.startsWith('Bcc:'))).toBe(false);
    expect(header(mime, 'Subject')).toBe('Hi Bcc: evil@example.com');
  });
});

describe('buildMimeMessage addresses', () => {
  it('with Greek names, encodes each name and keeps the address readable', () => {
    const mime = buildMimeMessage({
      ...base,
      from: { email: 'me@example.com', name: 'Δημήτρης Λοϊζίδης' },
      to: [{ email: 'a@example.com', name: 'Ρένερ Ενεργειακή Μονοπρόσωπη Ανώνυμη Εταιρεία' }],
      cc: [{ email: 'b@example.com', name: 'Λογιστήριο' }],
    });

    expect(decodeWords(header(mime, 'From'))).toBe('Δημήτρης Λοϊζίδης <me@example.com>');
    expect(decodeWords(header(mime, 'To'))).toBe('Ρένερ Ενεργειακή Μονοπρόσωπη Ανώνυμη Εταιρεία <a@example.com>');
    expect(decodeWords(header(mime, 'Cc'))).toBe('Λογιστήριο <b@example.com>');
  });

  it('with an ASCII name holding a comma and a quote, quotes and escapes it', () => {
    const mime = buildMimeMessage({ ...base, from: { email: 'me@example.com', name: 'Moon "Cube", Ltd' } });

    expect(header(mime, 'From')).toBe('"Moon \\"Cube\\", Ltd" <me@example.com>');
  });

  it('with several recipients, separates them with commas', () => {
    const mime = buildMimeMessage({ ...base, to: [{ email: 'a@example.com' }, { email: 'b@example.com' }] });

    expect(header(mime, 'To')).toBe('a@example.com, b@example.com');
  });

  it('with no copies, writes no Cc header', () => {
    const mime = buildMimeMessage({ ...base, cc: [] });

    expect(unfoldedHeaders(mime).some((line) => line.startsWith('Cc:'))).toBe(false);
  });

  it('with a line break in a name, cannot add a header', () => {
    const mime = buildMimeMessage({ ...base, from: { email: 'me@example.com', name: 'A\r\nBcc: evil@example.com' } });

    expect(unfoldedHeaders(mime).some((line) => line.startsWith('Bcc:'))).toBe(false);
  });

  it.each(['a@example.com\r\nBcc: evil@example.com', 'no-at-sign', 'a b@example.com', 'άλφα@example.com', 'a@b>,c@d'])(
    'with the address %j, is rejected',
    (email) => {
      const error = thrownBy(() => buildMimeMessage({ ...base, to: [{ email }] }));

      expect(error).toBeInstanceOf(GmailSendError);
      expect(error.kind).toBe(GmailErrorKind.Rejected);
    },
  );
});

describe('buildMimeMessage body', () => {
  it('with a Greek body, carries it as UTF-8 base64 that decodes to the same text', () => {
    const body = 'Αγαπητέ πελάτη,\r\nΣας επισυνάπτουμε το τιμολόγιο.';

    const mime = buildMimeMessage({ ...base, body });

    const part = parts(mime)[0] ?? '';
    expect(part).toContain('Content-Type: text/plain; charset=UTF-8');
    expect(part).toContain('Content-Transfer-Encoding: base64');
    expect(partBody(part).toString('utf8')).toBe(body);
  });

  it('with bare line feeds in the body, normalises them to CRLF', () => {
    const mime = buildMimeMessage({ ...base, body: 'one\ntwo\r\nthree' });

    expect(partBody(parts(mime)[0] ?? '').toString('utf8')).toBe('one\r\ntwo\r\nthree');
  });

  it('with no attachments, has only the body part', () => {
    const mime = buildMimeMessage({ ...base, attachments: [] });

    expect(parts(mime)).toHaveLength(1);
  });
});

describe('buildMimeMessage attachments', () => {
  const pdf = Uint8Array.from({ length: 100_000 }, (_value, index) => index % 256);
  const attachment = { filename: '2026-001.pdf', contentType: 'application/pdf', bytes: pdf };

  it('with a PDF, the decoded attachment has the same SHA-256 as the source bytes', () => {
    const mime = buildMimeMessage({ ...base, attachments: [attachment] });

    const decoded = partBody(parts(mime)[1] ?? '');
    expect(createHash('sha256').update(decoded).digest('hex')).toBe(createHash('sha256').update(pdf).digest('hex'));
  });

  it('with a PDF, names its type and an ASCII filename', () => {
    const mime = buildMimeMessage({ ...base, attachments: [attachment] });

    const part = (parts(mime)[1] ?? '').replace(/\r\n /g, ' ');
    expect(part).toContain('Content-Type: application/pdf');
    expect(part).toContain('Content-Transfer-Encoding: base64');
    expect(part).toContain('filename="2026-001.pdf"');
  });

  it('with a Greek filename, writes it percent-encoded per RFC 2231', () => {
    const filename = 'Τιμολόγιο (1).pdf';

    const mime = buildMimeMessage({ ...base, attachments: [{ ...attachment, filename }] });

    const encoded = /filename\*=UTF-8''([^\r\n;]+)/.exec(parts(mime)[1] ?? '')?.[1] ?? '';
    expect(decodeURIComponent(encoded)).toBe(filename);
    expect(encoded).not.toMatch(/[()]/);
  });

  it('with a line break in a filename, cannot add a part header', () => {
    const mime = buildMimeMessage({
      ...base,
      attachments: [{ ...attachment, filename: 'a.pdf\r\nX-Evil: 1' }],
    });

    expect((parts(mime)[1] ?? '').split('\r\n').some((line) => line.startsWith('X-Evil:'))).toBe(false);
  });

  it('with a body and a PDF, ends every line in CRLF and keeps every line to 76 chars', () => {
    const mime = buildMimeMessage({ ...base, body: 'Γεια\nσας', attachments: [attachment] });

    const lines = mime.split('\r\n');
    expect(mime.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    expect(lines.every((line) => line.length <= MAX_LINE)).toBe(true);
  });

  it('with any message, produces only ASCII', () => {
    const mime = buildMimeMessage({
      ...base,
      subject: 'Τιμολόγιο',
      body: 'Γεια',
      attachments: [{ ...attachment, filename: 'Τιμολόγιο.pdf' }],
    });

    expect(mime).toMatch(/^[\x00-\x7f]*$/);
  });
});
