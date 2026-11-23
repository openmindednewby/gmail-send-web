import { describe, expect, it } from 'vitest';
import { toGmailMessage } from './plainMail';

describe('toGmailMessage', () => {
  it('with plain-string addresses and one attachment, gives address objects and one attachment with its bytes', () => {
    const data = new Uint8Array([37, 80, 68, 70]);

    const result = toGmailMessage({
      from: 'me@example.com',
      to: ['a@example.com', 'b@example.com'],
      cc: ['c@example.com'],
      subject: 'Invoice 7',
      body: 'Hello',
      attachment: { filename: '7.pdf', contentType: 'application/pdf', data },
    });

    expect(result).toEqual({
      from: { email: 'me@example.com' },
      to: [{ email: 'a@example.com' }, { email: 'b@example.com' }],
      cc: [{ email: 'c@example.com' }],
      subject: 'Invoice 7',
      body: 'Hello',
      attachments: [{ filename: '7.pdf', contentType: 'application/pdf', bytes: data }],
    });
  });

  it('with no cc, gives an empty cc list', () => {
    const attachment = { filename: '1.pdf', contentType: 'application/pdf', data: new Uint8Array() };

    const result = toGmailMessage({ from: 'f@x.io', to: ['t@x.io'], cc: [], subject: 's', body: 'b', attachment });

    expect(result.cc).toEqual([]);
  });
});
