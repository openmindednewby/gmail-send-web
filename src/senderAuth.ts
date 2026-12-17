import type { GmailHeader } from './gmailParts';

const GOOGLE_SERVER = 'mx.google.com';
const RESULTS_HEADER = 'authentication-results';
const PASS = 'pass';

interface AuthResult {
  method: string;
  result: string;
  properties: ReadonlyMap<string, string>;
}

function withoutComments(value: string): string {
  return value.replace(/\([^()]*\)/g, ' ');
}

function propertiesOf(tokens: readonly string[]): ReadonlyMap<string, string> {
  const pairs = tokens.flatMap((token): [string, string][] => {
    const at = token.indexOf('=');
    return at <= 0 ? [] : [[token.slice(0, at).toLowerCase(), token.slice(at + 1).toLowerCase()]];
  });
  return new Map(pairs);
}

function resultOf(statement: string): AuthResult[] {
  const [first, ...rest] = statement.trim().split(/\s+/);
  const match = /^([a-z0-9-]+)=([a-z]+)$/i.exec(first ?? '');
  if (match === null) {
    return [];
  }
  return [{ method: (match[1] ?? '').toLowerCase(), result: (match[2] ?? '').toLowerCase(), properties: propertiesOf(rest) }];
}

function googleResults(headers: readonly GmailHeader[]): readonly AuthResult[] {
  const top = headers.find((header) => header.name.toLowerCase() === RESULTS_HEADER);
  const [server, ...statements] = withoutComments(top?.value ?? '').split(';');
  if (server?.trim().toLowerCase() !== GOOGLE_SERVER) {
    return [];
  }
  return statements.flatMap(resultOf);
}

function isDomain(value: string): boolean {
  return value.includes('.');
}

function coversDomain(signer: string, fromDomain: string): boolean {
  const domain = signer.slice(signer.lastIndexOf('@') + 1);
  return isDomain(domain) && (fromDomain === domain || fromDomain.endsWith(`.${domain}`));
}

function vouchesFor(auth: AuthResult, fromDomain: string): boolean {
  if (auth.result !== PASS) {
    return false;
  }
  if (auth.method === 'dmarc') {
    const headerFrom = auth.properties.get('header.from');
    return headerFrom === undefined || headerFrom === fromDomain;
  }
  if (auth.method === 'dkim') {
    const signer = auth.properties.get('header.d') ?? auth.properties.get('header.i');
    return signer !== undefined && coversDomain(signer, fromDomain);
  }
  return false;
}

/** True when Google's own Authentication-Results header shows dmarc=pass or a dkim=pass signed for the From domain. */
export function isSenderVerified(headers: readonly GmailHeader[], fromEmail: string): boolean {
  const at = fromEmail.lastIndexOf('@');
  const fromDomain = fromEmail.slice(at + 1).trim().toLowerCase();
  if (at === -1 || !isDomain(fromDomain)) {
    return false;
  }
  return googleResults(headers).some((auth) => vouchesFor(auth, fromDomain));
}
