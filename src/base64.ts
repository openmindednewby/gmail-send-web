const BYTES_PER_CALL = 0x8000;
const MIME_LINE_WIDTH = 76;

export const CRLF = '\r\n';

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += BYTES_PER_CALL) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + BYTES_PER_CALL));
  }
  return btoa(binary);
}

export function wrapBase64(encoded: string): string {
  const lines: string[] = [];
  for (let offset = 0; offset < encoded.length; offset += MIME_LINE_WIDTH) {
    lines.push(encoded.slice(offset, offset + MIME_LINE_WIDTH));
  }
  return lines.join(CRLF);
}

export function base64UrlToBytes(encoded: string): Uint8Array {
  const binary = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

export function asciiToBase64Url(ascii: string): string {
  return btoa(ascii).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}
