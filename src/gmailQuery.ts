import { GmailErrorKind } from './GmailErrorKind';
import { GmailSendError } from './GmailSendError';
import type { GmailSearch } from './readerTypes';

const PLAIN_ADDRESS = /^\w[\w.+-]*@[a-z\d-]+(?:\.[a-z\d-]+)+$/i;
const MS_PER_SECOND = 1000;

function refuse(reason: string): never {
  throw new GmailSendError(GmailErrorKind.Rejected, reason);
}

function term(operator: 'from' | 'to', address: string): string {
  return PLAIN_ADDRESS.test(address) ? `${operator}:${address}` : refuse('A search address is not valid');
}

export function gmailQuery({ senders, recipients, since }: GmailSearch): string {
  const terms = [
    ...senders.map((address) => term('from', address)),
    ...recipients.map((address) => term('to', address)),
  ];
  if (terms.length === 0) {
    refuse('Give at least one sender or recipient to search for');
  }
  const sinceSeconds = Math.floor(since.getTime() / MS_PER_SECOND);
  if (Number.isNaN(sinceSeconds)) {
    refuse('The search start date is not valid');
  }
  return `{${terms.join(' ')}} after:${sinceSeconds}`;
}
