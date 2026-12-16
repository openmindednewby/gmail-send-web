import type { MailAddress } from './mailTypes';

export interface GmailHeader {
  name: string;
  value: string;
}

export interface GmailPartBody {
  attachmentId?: string;
  size?: number;
  data?: string;
}

export interface GmailPart {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: readonly GmailHeader[];
  body?: GmailPartBody;
  parts?: readonly GmailPart[];
}

const TYPE_BY_EXTENSION = new Map([
  ['pdf', 'application/pdf'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['png', 'image/png'],
]);
const TYPE_BY_DECLARED = new Map([
  ['application/pdf', 'application/pdf'],
  ['image/jpeg', 'image/jpeg'],
  ['image/jpg', 'image/jpeg'],
  ['image/png', 'image/png'],
]);

export function usableTypeOf(part: GmailPart): string | undefined {
  if (part.body?.size === 0) {
    return undefined;
  }
  const extension = part.filename?.split('.').pop()?.toLowerCase() ?? '';
  return TYPE_BY_DECLARED.get(part.mimeType?.toLowerCase() ?? '') ?? TYPE_BY_EXTENSION.get(extension);
}

export function leafParts(part: GmailPart): readonly GmailPart[] {
  const children = part.parts ?? [];
  return children.length === 0 ? [part] : children.flatMap(leafParts);
}

export function headerOf(part: GmailPart, name: string): string {
  return part.headers?.find((header) => header.name.toLowerCase() === name)?.value ?? '';
}

export function isInline(part: GmailPart): boolean {
  return headerOf(part, 'content-disposition').trim().toLowerCase().startsWith('inline');
}

export function parseAddress(header: string): MailAddress {
  const open = header.lastIndexOf('<');
  const close = header.indexOf('>', open);
  if (open === -1 || close === -1) {
    return { email: header.trim() };
  }
  const email = header.slice(open + 1, close).trim();
  const name = header.slice(0, open).trim().replace(/^"(.*)"$/, '$1').replace(/\\(.)/g, '$1');
  return name === '' ? { email } : { email, name };
}
