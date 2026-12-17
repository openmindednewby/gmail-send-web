import { bytesToBase64, CRLF, wrapBase64 } from './base64';
import { GmailErrorKind } from './GmailErrorKind';
import { GmailSendError } from './GmailSendError';
import { addressHeader, contentIdHeader, contentTypeValue, dispositionHeader, headerText } from './headers';
import type { MailAttachment, MailInlineImage, MailMessage } from './mailTypes';

const BOUNDARY = 'dloizides-gmail-send-mixed';
const RELATED_BOUNDARY = 'dloizides-gmail-send-related';
const ALTERNATIVE_BOUNDARY = 'dloizides-gmail-send-alternative';
const ENCODING_HEADER = 'Content-Transfer-Encoding: base64';

const encoder = new TextEncoder();

function encodedTextPart(mediaType: string, text: string): string[] {
  const canonical = text.replace(/\r\n|\r|\n/g, CRLF);
  return [
    `Content-Type: ${mediaType}; charset=UTF-8`,
    ENCODING_HEADER,
    '',
    wrapBase64(bytesToBase64(encoder.encode(canonical))),
  ];
}

function attachmentPart(attachment: MailAttachment): string[] {
  return [
    `Content-Type: ${contentTypeValue(attachment.contentType)}`,
    ENCODING_HEADER,
    dispositionHeader(attachment.filename),
    '',
    wrapBase64(bytesToBase64(attachment.bytes)),
  ];
}

function assertInlineImage(image: MailInlineImage, html: string): void {
  if (!/^image\/[A-Za-z0-9.+-]+$/.test(image.contentType) || !html.includes(`cid:${image.cid}`)) {
    throw new GmailSendError(GmailErrorKind.Rejected, 'The inline image is not an image named by the html');
  }
}

function inlineImagePart(image: MailInlineImage, html: string): string[] {
  assertInlineImage(image, html);
  return [
    `Content-Type: ${contentTypeValue(image.contentType)}`,
    ENCODING_HEADER,
    contentIdHeader(image.cid),
    'Content-Disposition: inline',
    '',
    wrapBase64(bytesToBase64(image.bytes)),
  ];
}

function delimited(boundary: string, parts: readonly string[][]): string[] {
  return [...parts.flatMap((part) => [`--${boundary}`, ...part]), `--${boundary}--`];
}

function multipartPart(subtype: string, boundary: string, parts: readonly string[][], rootType?: string): string[] {
  const typeLine = rootType === undefined ? [] : [` type="${rootType}";`];
  return [`Content-Type: multipart/${subtype};`, ...typeLine, ` boundary="${boundary}"`, '', ...delimited(boundary, parts)];
}

function bodyPart(message: MailMessage, html: string): string[] {
  const alternative = multipartPart('alternative', ALTERNATIVE_BOUNDARY, [
    encodedTextPart('text/plain', message.body),
    encodedTextPart('text/html', html),
  ]);
  const images = message.inlineImages ?? [];
  if (images.length === 0) {
    return alternative;
  }
  const imageParts = images.map((image) => inlineImagePart(image, html));
  return multipartPart('related', RELATED_BOUNDARY, [alternative, ...imageParts], 'multipart/alternative');
}

function topHeaders(message: MailMessage): string[] {
  const copies = message.cc ?? [];
  return [
    addressHeader('From', [message.from]),
    addressHeader('To', message.to),
    ...(copies.length > 0 ? [addressHeader('Cc', copies)] : []),
    `Subject: ${headerText(message.subject)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${BOUNDARY}"`,
  ];
}

/** Builds the ASCII RFC 5322 text of a message: encoded headers, base64 parts, CRLF line ends. */
export function buildMimeMessage(message: MailMessage): string {
  const body = message.html === undefined ? encodedTextPart('text/plain', message.body) : bodyPart(message, message.html);
  const parts = [body, ...(message.attachments ?? []).map(attachmentPart)];
  return [...topHeaders(message), '', ...delimited(BOUNDARY, parts), ''].join(CRLF);
}
