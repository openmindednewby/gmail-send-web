import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { escapeHtml } from './escapeHtml';
import { GmailErrorKind } from './GmailErrorKind';
import { GmailSendError } from './GmailSendError';
import type { MailMessage } from './mailTypes';
import { buildMimeMessage } from './mime';
import { leaves, mediaType, parseMime } from './testing/mimeParse';

const MAX_LINE = 76;
const LOGO_SIZE = 5000;
const PDF_SIZE = 300;
const logo = Uint8Array.from({ length: LOGO_SIZE }, (_value, index) => (index * 7) % 256);
const pdf = Uint8Array.from({ length: PDF_SIZE }, (_value, index) => (index * 13) % 256);
const plain: MailMessage = {
  from: { email: 'me@example.com', name: 'Δημήτρης' },
  to: [{ email: 'client@example.com' }],
  cc: [{ email: 'copy@example.com' }],
  subject: 'Τιμολόγιο 2026-001',
  body: 'Hello\nThanks',
  attachments: [{ filename: 'invoice.pdf', contentType: 'application/pdf', bytes: pdf }],
};
const LONGEST_CID = 62;
const CRLF_TEXT = String.fromCharCode(13, 10);
const logoImage = { cid: 'logo@invoice', contentType: 'image/png', bytes: logo };
const withHtml: MailMessage = {
  ...plain,
  html: '<p>Hello</p><img src="cid:logo@invoice">',
  inlineImages: [logoImage],
};

function sha(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function thrownBy(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('buildMimeMessage with html', () => {
  it('with html, nests mixed > related > alternative holding the plain text and the html', () => {
    const root = parseMime(buildMimeMessage(withHtml));

    const related = root.parts[0];
    const alternative = related?.parts[0];
    expect(mediaType(root)).toBe('multipart/mixed');
    expect(related === undefined ? '' : mediaType(related)).toBe('multipart/related');
    expect(related?.headers['content-type']).toContain('type="multipart/alternative"');
    expect(alternative?.parts.map(mediaType)).toEqual(['text/plain', 'text/html']);
    expect(alternative?.parts[0]?.body.toString('utf8')).toBe('Hello\r\nThanks');
    expect(alternative?.parts[1]?.body.toString('utf8')).toBe(withHtml.html);
  });

  it('with an inline logo, carries its bytes inside the related part with a Content-ID and inline disposition', () => {
    const root = parseMime(buildMimeMessage(withHtml));

    const image = root.parts[0]?.parts[1];
    expect(image === undefined ? '' : mediaType(image)).toBe('image/png');
    expect(image?.headers['content-id']).toBe('<logo@invoice>');
    expect(image?.headers['content-disposition']).toBe('inline');
    expect(sha(image?.body ?? Buffer.alloc(0))).toBe(sha(logo));
  });

  it('with no inline images, has no image part anywhere', () => {
    const root = parseMime(buildMimeMessage({ ...withHtml, inlineImages: [] }));

    expect(leaves(root).map(mediaType)).toEqual(['text/plain', 'text/html', 'application/pdf']);
  });

  it('with html, keeps the PDF attachment, subject, recipients and copies as without html', () => {
    const before = parseMime(buildMimeMessage(plain));

    const after = parseMime(buildMimeMessage(withHtml));

    const attachment = after.parts[1];
    for (const name of ['from', 'to', 'cc', 'subject']) {
      expect(after.headers[name]).toBe(before.headers[name]);
    }
    expect(after.parts).toHaveLength(2);
    expect(attachment?.headers['content-disposition']).toBe(before.parts[1]?.headers['content-disposition']);
    expect(sha(attachment?.body ?? Buffer.alloc(0))).toBe(sha(pdf));
  });

  it('with html and a logo, ends every line in CRLF and keeps every line to 76 chars', () => {
    const mime = buildMimeMessage(withHtml);

    expect(mime.replace(/\r\n/g, '').includes('\n')).toBe(false);
    expect(mime.split('\r\n').every((line) => line.length <= MAX_LINE)).toBe(true);
  });

  it('with a line break in a Content-ID, refuses the message', () => {
    const message = { ...withHtml, inlineImages: [{ cid: 'a\r\nX-Evil: 1', contentType: 'image/png', bytes: logo }] };

    const error = thrownBy(() => buildMimeMessage(message));

    expect(error).toBeInstanceOf(GmailSendError);
    expect((error as GmailSendError).kind).toBe(GmailErrorKind.Rejected);
  });

  it('with the longest allowed Content-ID, keeps its header line to 76 chars', () => {
    const cid = `${'a'.repeat(LONGEST_CID - 'x@invoice'.length)}x@invoice`;
    const message = { ...withHtml, html: `<img src="cid:${cid}">`, inlineImages: [{ ...logoImage, cid }] };

    const mime = buildMimeMessage(message);

    const line = mime.split(CRLF_TEXT).find((candidate) => candidate.startsWith('Content-ID:')) ?? '';
    expect(line).toBe(`Content-ID: <${cid}>`);
    expect(line.length).toBeLessThanOrEqual(MAX_LINE);
  });

  it.each([
    ['one char past the longest', `${'a'.repeat(LONGEST_CID + 1 - 'x@invoice'.length)}x@invoice`, 'image/png'],
    ['no local@domain form', 'logo', 'image/png'],
    ['a type that is not an image', 'logo@invoice', 'text/html'],
  ])('with an inline image having %s, refuses the message', (_case, cid, contentType) => {
    const message = { ...withHtml, html: `<img src="cid:${cid}">`, inlineImages: [{ cid, contentType, bytes: logo }] };

    const error = thrownBy(() => buildMimeMessage(message));

    expect(error).toBeInstanceOf(GmailSendError);
    expect((error as GmailSendError).kind).toBe(GmailErrorKind.Rejected);
  });

  it('with an inline image the html never names, refuses the message', () => {
    const message = { ...withHtml, html: '<p>Hello</p>' };

    const error = thrownBy(() => buildMimeMessage(message));

    expect(error).toBeInstanceOf(GmailSendError);
    expect((error as GmailSendError).kind).toBe(GmailErrorKind.Rejected);
  });

  it('with no html, builds the same bytes as before html existed (guard)', () => {
    const mime = buildMimeMessage({ ...plain, inlineImages: withHtml.inlineImages });

    expect(sha(mime)).toBe('1cfb5e7ec974530348dfe88aa5f4e58cc41d41cc26bbabd031b1e45147550505');
  });
});

describe('escapeHtml', () => {
  it('with tags, quotes and ampersands, returns text that holds no markup', () => {
    const typed = `<a href="https://evil.example">x</a> & 'q'`;

    const escaped = escapeHtml(typed);

    expect(escaped).toBe('&lt;a href=&quot;https://evil.example&quot;&gt;x&lt;/a&gt; &amp; &#39;q&#39;');
  });

  it('with plain Greek text, returns it unchanged', () => {
    const escaped = escapeHtml('Ευχαριστώ, Δημήτρης');

    expect(escaped).toBe('Ευχαριστώ, Δημήτρης');
  });
});
