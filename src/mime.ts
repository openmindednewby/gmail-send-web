import { bytesToBase64, CRLF, wrapBase64 } from './base64';
import { addressHeader, contentTypeValue, dispositionHeader, headerText } from './headers';
import type { MailAttachment, MailMessage } from './mailTypes';

const BOUNDARY = 'dloizides-gmail-send-mixed';
const ENCODING_HEADER = 'Content-Transfer-Encoding: base64';

const encoder = new TextEncoder();

function textPart(body: string): string[] {
  const canonical = body.replace(/\r\n|\r|\n/g, CRLF);
  return [
    'Content-Type: text/plain; charset=UTF-8',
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
  const parts = [textPart(message.body), ...(message.attachments ?? []).map(attachmentPart)];
  const delimited = parts.flatMap((part) => [`--${BOUNDARY}`, ...part]);
  return [...topHeaders(message), '', ...delimited, `--${BOUNDARY}--`, ''].join(CRLF);
}
