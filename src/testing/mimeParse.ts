export interface MimeNode {
  headers: Record<string, string | undefined>;
  body: Buffer;
  parts: MimeNode[];
}

const CRLF = '\r\n';

function parseHeaders(head: string): Record<string, string | undefined> {
  const headers: Record<string, string | undefined> = {};
  for (const line of head.replace(/\r\n[ \t]/g, ' ').split(CRLF)) {
    const colon = line.indexOf(':');
    headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }
  return headers;
}

function splitParts(body: string, boundary: string): string[] {
  return `${CRLF}${body}`
    .split(`${CRLF}--${boundary}`)
    .slice(1)
    .filter((segment) => !segment.startsWith('--'))
    .map((segment) => segment.slice(CRLF.length));
}

export function parseMime(raw: string): MimeNode {
  const split = raw.indexOf(`${CRLF}${CRLF}`);
  const headers = parseHeaders(raw.slice(0, split));
  const rest = raw.slice(split + 2 * CRLF.length);
  const boundary = /boundary="([^"]+)"/.exec(headers['content-type'] ?? '')?.[1];
  if (boundary !== undefined) {
    return { headers, body: Buffer.alloc(0), parts: splitParts(rest, boundary).map(parseMime) };
  }
  const base64 = headers['content-transfer-encoding'] === 'base64';
  const body = base64 ? Buffer.from(rest.replace(/\r\n/g, ''), 'base64') : Buffer.from(rest, 'utf8');
  return { headers, body, parts: [] };
}

export function mediaType(node: MimeNode): string {
  return (node.headers['content-type'] ?? '').split(';')[0]?.trim() ?? '';
}

export function leaves(node: MimeNode): MimeNode[] {
  return node.parts.length === 0 ? [node] : node.parts.flatMap(leaves);
}
