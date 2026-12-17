import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGmailReader } from './gmailReader';
import { installFakeGmail, mail, readInto, search } from './testing/fakeGmail';
import { installFakeGoogle } from './testing/fakeGoogle';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  installFakeGoogle();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('createGmailReader read sender verification', () => {
  it('with Google reporting dmarc=pass for the From domain, marks the sender verified', async () => {
    const verifiedMail = mail('m1', []);
    verifiedMail.payload.headers?.push({
      name: 'Authentication-Results',
      value: 'mx.google.com; dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=supplier.example',
    });
    installFakeGmail({ mails: [verifiedMail, mail('m2', [])] });

    const read = await readInto([], createGmailReader({ clientId: 'c' }).read(search));

    expect(read).toMatchObject([
      { id: 'm1', senderVerified: true },
      { id: 'm2', senderVerified: false },
    ]);
  });
});
