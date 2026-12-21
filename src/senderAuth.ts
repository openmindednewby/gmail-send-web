import type { GmailHeader } from './gmailParts';

const GOOGLE_SERVER = 'mx.google.com';
const RESULTS_HEADER = 'authentication-results';
const PASS = 'pass';
const DKIM = 'dkim';
const DMARC = 'dmarc';
const MIN_LABELS = 2;
const LABEL_CHARS = /^[a-z0-9-]+$/;
const LOCAL_PART_CHARS = /^[a-z0-9._+=-]*$/;
const UNSAFE_CHARS = /["\\]/;
const PLAIN_QUOTED_STRING = /"[^"\\;()]*"/g;
const QUOTED_PLACEHOLDER = 'quoted';

interface AuthResult {
  method: string;
  result: string;
  properties: ReadonlyMap<string, string>;
}

function hasFlatComments(value: string): boolean {
  let depth = 0;
  for (const char of value) {
    if (char === '(') {
      depth += 1;
    } else if (char === ')') {
      depth -= 1;
    }
    if (depth < 0 || depth > 1) {
      return false;
    }
  }
  return depth === 0;
}

function withoutComments(value: string): string {
  return value.replace(/\([^()]*\)/g, ' ');
}

function propertiesOf(tokens: readonly string[]): ReadonlyMap<string, string> | undefined {
  const pairs = tokens.map((token): [string, string] => {
    const at = token.indexOf('=');
    return at <= 0 ? ['', ''] : [token.slice(0, at).toLowerCase(), token.slice(at + 1).toLowerCase()];
  });
  const properties = new Map(pairs);
  return properties.has('') || properties.size !== pairs.length ? undefined : properties;
}

function resultOf(statement: string): AuthResult[] {
  const [first, ...rest] = statement.trim().split(/\s+/);
  const match = /^([a-z0-9-]+)=([a-z]+)$/i.exec(first ?? '');
  const properties = propertiesOf(rest);
  if (match === null || properties === undefined) {
    return [];
  }
  return [{ method: (match[1] ?? '').toLowerCase(), result: (match[2] ?? '').toLowerCase(), properties }];
}

function googleResults(headers: readonly GmailHeader[]): readonly AuthResult[] {
  const raw = headers.find((header) => header.name.toLowerCase() === RESULTS_HEADER)?.value ?? '';
  const value = raw.replace(PLAIN_QUOTED_STRING, QUOTED_PLACEHOLDER);
  if (UNSAFE_CHARS.test(value) || !hasFlatComments(value)) {
    return [];
  }
  const [server, ...statements] = withoutComments(value).split(';');
  if (server?.trim().toLowerCase() !== GOOGLE_SERVER) {
    return [];
  }
  return statements.flatMap(resultOf).filter(({ method }) => method === DKIM || method === DMARC);
}

function isDomain(value: string): boolean {
  const labels = value.split('.');
  const isLabel = (label: string): boolean => LABEL_CHARS.test(label) && !label.startsWith('-') && !label.endsWith('-');
  return labels.length >= MIN_LABELS && labels.every(isLabel);
}

function signerDomain(properties: ReadonlyMap<string, string>): string | undefined {
  const domain = properties.get('header.d');
  if (domain !== undefined) {
    return isDomain(domain) ? domain : undefined;
  }
  const [local, identityDomain, ...extra] = (properties.get('header.i') ?? '').split('@');
  const wellFormed = extra.length === 0 && LOCAL_PART_CHARS.test(local ?? '') && isDomain(identityDomain ?? '');
  return wellFormed ? identityDomain : undefined;
}

function vouchesFor(auth: AuthResult, fromDomain: string): boolean {
  if (auth.result !== PASS) {
    return false;
  }
  if (auth.method === DMARC) {
    return auth.properties.get('header.from') === fromDomain;
  }
  const signer = signerDomain(auth.properties);
  return signer !== undefined && (fromDomain === signer || fromDomain.endsWith(`.${signer}`));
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
