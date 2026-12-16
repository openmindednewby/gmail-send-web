import { describe, expect, it } from 'vitest';
import { parseAddress } from './gmailParts';

describe('parseAddress', () => {
  it.each([
    ['"Shop, \\"Main\\" Ltd" <a@one.example>', { name: 'Shop, "Main" Ltd', email: 'a@one.example' }],
    ['<a@one.example>', { email: 'a@one.example' }],
    ['a@one.example', { email: 'a@one.example' }],
  ])('AC-22 with the sender header %s, gives its name and address', (header, expected) => {
    const address = parseAddress(header);

    expect(address).toEqual(expected);
  });
});
