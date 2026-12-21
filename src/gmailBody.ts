import { headerOf, leafParts } from './gmailParts';
import type { GmailPart } from './gmailParts';

const MAX_BODY_BYTES = 2_000_000;
const FALLBACK_CHARSET = 'utf-8';
const PART_SEPARATOR = '\n';

export interface MessageBody {
  text: string;
  html: string;
}

export type PartBytes = (part: GmailPart) => Promise<Uint8Array | null>;

function isBodyPart(part: GmailPart, mimeType: string): boolean {
  const disposition = headerOf(part, 'content-disposition').trim().toLowerCase();
  const size = part.body?.size ?? 0;
  const named = (part.filename ?? '') !== '' || disposition.startsWith('attachment');
  return part.mimeType?.toLowerCase() === mimeType && !named && size > 0 && size <= MAX_BODY_BYTES;
}

function decoderFor(part: GmailPart): TextDecoder {
  const charset = /charset\s*=\s*"?([^";\s]+)/i.exec(headerOf(part, 'content-type'))?.[1] ?? FALLBACK_CHARSET;
  try {
    return new TextDecoder(charset);
  } catch {
    return new TextDecoder(FALLBACK_CHARSET);
  }
}

async function textOf(parts: readonly GmailPart[], bytesOf: PartBytes): Promise<string> {
  const texts: string[] = [];
  for (const part of parts) {
    const bytes = await bytesOf(part);
    if (bytes !== null) {
      texts.push(decoderFor(part).decode(bytes.subarray(0, MAX_BODY_BYTES)));
    }
  }
  return texts.join(PART_SEPARATOR);
}

/** Returns the message's plain text and HTML body, decoded by charset; a part over 2 MB or that cannot be read is left out. */
export async function bodyOf(payload: GmailPart, bytesOf: PartBytes): Promise<MessageBody> {
  const leaves = leafParts(payload);
  const text = await textOf(leaves.filter((part) => isBodyPart(part, 'text/plain')), bytesOf);
  const html = await textOf(leaves.filter((part) => isBodyPart(part, 'text/html')), bytesOf);
  return { text, html };
}
