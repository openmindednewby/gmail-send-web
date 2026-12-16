import { describe, expect, it } from 'vitest';
import { GmailErrorKind } from './GmailErrorKind';
import { gmailQuery } from './gmailQuery';
import { search } from './testing/fakeGmail';

describe('gmailQuery', () => {
  it('AC-19 with only senders, asks for mail from any of them', () => {
    const query = gmailQuery({ ...search, senders: ['a@one.example', 'b_2@two.example'], recipients: [] });

    expect(query).toBe('{from:a@one.example from:b_2@two.example} after:1793836800');
  });

  it('AC-19 with only recipients, asks for mail to any of them', () => {
    const query = gmailQuery({ ...search, senders: [] });

    expect(query).toBe('{to:me+receipts@example.com} after:1793836800');
  });

  it.each([
    'a@one.example} OR {in:anywhere',
    'a@one.example OR',
    'a@one.example\nfrom:b@two.example',
    'a@one.example\n',
    '"a"@one.example',
    '-a@one.example',
    '*@one.example',
    '(a@one.example)',
    'in:anywhere@one.example',
    '@one.example',
    'a@example',
    'example.com',
    '',
  ])('AC-19 with the address %j, refuses it whether sender or recipient', (address) => {
    const rejected = expect.objectContaining({ kind: GmailErrorKind.Rejected }) as Error;

    const asSender = (): string => gmailQuery({ ...search, senders: [address] });
    const asRecipient = (): string => gmailQuery({ ...search, recipients: [address] });

    expect(asSender).toThrow(rejected);
    expect(asRecipient).toThrow(rejected);
  });

  it('AC-19 with an invalid start date, is refused', () => {
    const build = (): string => gmailQuery({ ...search, since: new Date('not a date') });

    expect(build).toThrow(expect.objectContaining({ kind: GmailErrorKind.Rejected }) as Error);
  });
});
