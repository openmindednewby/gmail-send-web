import { describe, expect, it } from 'vitest';
import { parseAddress, usableTypeOf } from './gmailParts';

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

describe('usableTypeOf', () => {
  it('AC-21 with image/jpg and a name without an extension, gives image/jpeg', () => {
    const type = usableTypeOf({ mimeType: 'image/jpg', filename: 'photo', body: { attachmentId: 'a', size: 3 } });

    expect(type).toBe('image/jpeg');
  });
});
