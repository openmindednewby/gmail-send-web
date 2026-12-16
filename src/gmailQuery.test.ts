import { describe, expect, it } from 'vitest';
import { GmailErrorKind } from './GmailErrorKind';
import { gmailQueries } from './gmailQuery';
import { search } from './testing/fakeGmail';

describe('gmailQueries', () => {
  it('AC-19 with only senders, asks for mail from any of them', () => {
    const queries = gmailQueries({ ...search, senders: ['a@one.example', 'b_2@two.example'], recipients: [] });

    expect(queries).toEqual(['{from:a@one.example from:b_2@two.example} after:1793836800']);
  });

  it('AC-19 with only recipients, asks for mail to any of them', () => {
    const queries = gmailQueries({ ...search, senders: [] });

    expect(queries).toEqual(['{to:me+receipts@example.com} after:1793836800']);
  });

  it('AC-19 with 500 senders, puts each in exactly one short search that keeps the date limit', () => {
    const senders = Array.from({ length: 500 }, (_, index) => `billing${index}@supplier.example`);

    const queries = gmailQueries({ ...search, senders });

    const terms = queries.flatMap((query) => /^\{(.+)\} after:1793836800$/.exec(query)?.[1]?.split(' ') ?? []);
    expect(terms).toEqual([...senders.map((address) => `from:${address}`), 'to:me+receipts@example.com']);
    expect(Math.max(...queries.map(({ length }) => length))).toBeLessThanOrEqual(1100);
  });

  it('AC-19 with one unsafe address after 499 good ones, refuses the whole search', () => {
    const senders = Array.from({ length: 499 }, (_, index) => `billing${index}@supplier.example`);

    const build = (): string[] => gmailQueries({ ...search, senders: [...senders, '*@supplier.example'] });

    expect(build).toThrow(expect.objectContaining({ kind: GmailErrorKind.Rejected }) as Error);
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

    const asSender = (): string[] => gmailQueries({ ...search, senders: [address] });
    const asRecipient = (): string[] => gmailQueries({ ...search, recipients: [address] });

    expect(asSender).toThrow(rejected);
    expect(asRecipient).toThrow(rejected);
  });

  it('AC-19 with an invalid start date, is refused', () => {
    const build = (): string[] => gmailQueries({ ...search, since: new Date('not a date') });

    expect(build).toThrow(expect.objectContaining({ kind: GmailErrorKind.Rejected }) as Error);
  });
});
