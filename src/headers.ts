import { bytesToBase64, CRLF } from './base64';
import { GmailErrorKind } from './GmailErrorKind';
import { GmailSendError } from './GmailSendError';
import type { MailAddress } from './mailTypes';

const FOLD = `${CRLF} `;
const ADDRESS_SEPARATOR = `,${FOLD}`;
const MAX_BYTES_PER_WORD = 39;
const MAX_PLAIN_LENGTH = 65;
const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;
const EMAIL_SHAPE = /^[^@]+@[^@]+$/;
const EMAIL_FORBIDDEN = /[^\x21-\x7e]|[<>,;"]/;
const RFC2231_UNSAFE = /['()*]/g;
const HEX = 16;

const encoder = new TextEncoder();

function singleLine(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').trim();
}

function isPlain(text: string): boolean {
  return PRINTABLE_ASCII.test(text) && !text.includes('=?') && text.length <= MAX_PLAIN_LENGTH;
}

function splitForWords(text: string): string[] {
  const chunks: string[] = [];
  let current = '';
  let currentBytes = 0;
  for (const character of text) {
    const size = encoder.encode(character).length;
    if (currentBytes + size > MAX_BYTES_PER_WORD) {
      chunks.push(current);
      current = '';
      currentBytes = 0;
    }
    current += character;
    currentBytes += size;
  }
  chunks.push(current);
  return chunks;
}

function encodeWords(text: string): string {
  return splitForWords(text)
    .map((chunk) => `=?UTF-8?B?${bytesToBase64(encoder.encode(chunk))}?=`)
    .join(FOLD);
}

function quoted(text: string): string {
  return `"${text.replace(/(["\\])/g, '\\$1')}"`;
}

function assertValidEmail(email: string): void {
  if (!EMAIL_SHAPE.test(email) || EMAIL_FORBIDDEN.test(email)) {
    throw new GmailSendError(GmailErrorKind.Rejected, 'The email address is not valid');
  }
}

function formatAddress(address: MailAddress): string {
  assertValidEmail(address.email);
  const name = singleLine(address.name ?? '');
  if (name === '') {
    return address.email;
  }
  const phrase = isPlain(name) ? quoted(name) : encodeWords(name);
  return `${phrase}${FOLD}<${address.email}>`;
}

export function headerText(text: string): string {
  const line = singleLine(text);
  return isPlain(line) ? line : encodeWords(line);
}

export function addressHeader(name: string, addresses: readonly MailAddress[]): string {
  return `${name}: ${addresses.map(formatAddress).join(ADDRESS_SEPARATOR)}`;
}

function filenameParameter(filename: string): string {
  const name = singleLine(filename);
  if (isPlain(name) && !/["\\]/.test(name)) {
    return `filename="${name}"`;
  }
  const encoded = encodeURIComponent(name).replace(
    RFC2231_UNSAFE,
    (character) => `%${character.charCodeAt(0).toString(HEX).toUpperCase()}`,
  );
  return `filename*=UTF-8''${encoded}`;
}

export function dispositionHeader(filename: string): string {
  return `Content-Disposition: attachment;${FOLD}${filenameParameter(filename)}`;
}

export function contentTypeValue(contentType: string): string {
  return singleLine(contentType);
}

const CONTENT_ID = /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+$/;
const MAX_CONTENT_ID = 62;

export function contentIdHeader(cid: string): string {
  if (cid.length > MAX_CONTENT_ID || !CONTENT_ID.test(cid)) {
    throw new GmailSendError(GmailErrorKind.Rejected, 'The inline image id is not valid');
  }
  return `Content-ID: <${cid}>`;
}
