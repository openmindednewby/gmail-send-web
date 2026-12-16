import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GmailErrorKind } from './GmailErrorKind';
import { createGmailReader } from './gmailReader';
import type { ReceivedMessage } from './readerTypes';
import { base64Url, filePart, installFakeGmail, mail, readInto, search } from './testing/fakeGmail';
import { installFakeGoogle, jsonReply } from './testing/fakeGoogle';
import { failure } from './testing/senderFixtures';

const TEN_MEGABYTES = 10_000_000;
const ATTACHMENT = '/messages/m1/attachments/att-1';
const photoMail = mail('m1', [filePart('1', 'photo.jpg', 'image/jpeg', 'att-1', TEN_MEGABYTES)]);
const mails = [photoMail, mail('m2', [])];

function dropped(): never {
  throw new TypeError('Failed to fetch');
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  installFakeGoogle();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('createGmailReader read with one mail failing', () => {
  it('AC-21 with a 10 MB photo arriving over 1 Mbps, waits for it', async () => {
    const secondsAtOneMbps = (TEN_MEGABYTES * (4 / 3) * 8) / 1_000_000;
    const slowly = (): unknown =>
      new Promise((resolve) => {
        setTimeout(() => resolve(jsonReply(200, { data: base64Url('photo') })), secondsAtOneMbps * 1000);
      });
    installFakeGmail({ mails: [photoMail], replyTo: { [ATTACHMENT]: slowly } });
    const reading = readInto([], createGmailReader({ clientId: 'c' }).read(search)).catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(secondsAtOneMbps * 1000);

    expect(await reading).toMatchObject([{ id: 'm1', attachments: [{ partId: '1' }], failedAttachments: [] }]);
  });

  it('AC-23 with a download that never finishes, ends it, names the file and reads the next mail', async () => {
    installFakeGmail({ mails, replyTo: { [ATTACHMENT]: () => new Promise(() => undefined) } });
    const reading = readInto([], createGmailReader({ clientId: 'c' }).read(search)).catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(5 * 60_000);

    expect(await reading).toMatchObject([
      {
        id: 'm1',
        hasUsableAttachment: true,
        attachments: [],
        failedAttachments: [{ partId: '1', filename: 'photo.jpg', contentType: 'image/jpeg' }],
      },
      { id: 'm2', failedAttachments: [] },
    ]);
  });

  it.each([
    ['without data', (): unknown => jsonReply(200, { size: 3 })],
    ['with damaged data', (): unknown => jsonReply(200, { data: '*' })],
    ['answered 503', (): unknown => jsonReply(503, {})],
    ['answered 400', (): unknown => jsonReply(400, {})],
  ])('AC-23 with an attachment %s, names the file and reads the next mail', async (_name, reply) => {
    installFakeGmail({ mails, replyTo: { [ATTACHMENT]: reply } });
    const kept: ReceivedMessage[] = [];

    await readInto(kept, createGmailReader({ clientId: 'c' }).read(search)).catch(() => undefined);

    expect(kept).toMatchObject([{ id: 'm1', attachments: [], failedAttachments: [{ partId: '1' }] }, { id: 'm2' }]);
  });

  it('AC-23 with an attachment refused for quota, stops with Rejected', async () => {
    const gmail = installFakeGmail({ mails, replyTo: { [ATTACHMENT]: () => jsonReply(429, {}) } });

    const error = await failure(readInto([], createGmailReader({ clientId: 'c' }).read(search)));

    expect(error).toMatchObject({ kind: GmailErrorKind.Rejected, status: 429 });
    expect(gmail.calls.some(({ url }) => url.pathname.endsWith('/messages/m2'))).toBe(false);
  });

  it('AC-23 with one unreadable mail, reads the later ones and then gives Network', async () => {
    installFakeGmail({ mails, replyTo: { '/messages/m1': () => jsonReply(503, {}) } });
    const kept: ReceivedMessage[] = [];

    const error = await failure(readInto(kept, createGmailReader({ clientId: 'c' }).read(search)));

    expect(kept.map(({ id }) => id)).toEqual(['m2']);
    expect(error.kind).toBe(GmailErrorKind.Network);
  });

  it('AC-23 with every mail failing, stops after three instead of trying them all', async () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const replyTo = Object.fromEntries(ids.map((id) => [`/messages/${id}`, dropped]));
    const gmail = installFakeGmail({ mails: ids.map((id) => mail(id, [])), replyTo });

    const error = await failure(readInto([], createGmailReader({ clientId: 'c' }).read(search)));

    expect(error.kind).toBe(GmailErrorKind.Network);
    expect(gmail.calls).toHaveLength(1 + 3);
  });

  it('AC-23 with a mail deleted after it was listed, skips it and reads the rest', async () => {
    installFakeGmail({ mails: [mail('m2', [])], pages: [['deleted', 'm2']] });
    const kept: ReceivedMessage[] = [];

    const outcome = await readInto(kept, createGmailReader({ clientId: 'c' }).read(search)).catch(
      (error: unknown) => error,
    );

    expect(outcome).toBe(kept);
    expect(kept.map(({ id }) => id)).toEqual(['m2']);
  });
});

describe('createGmailReader read with the sign-in running out', () => {
  it('AC-23 with the token expiring midway, ends with SignInExpired, opens no sign-in and keeps the first mail', async () => {
    const google = installFakeGoogle(['old', 'new']);
    installFakeGmail({ mails });
    const reader = createGmailReader({ clientId: 'c' });
    const messages = reader.read(search);
    const first = await messages.next();
    vi.setSystemTime(Date.now() + 3600 * 1000);

    const error = await failure(messages.next());

    expect(first.value).toMatchObject({ id: 'm1' });
    expect(error.kind).toBe(GmailErrorKind.SignInExpired);
    expect(google.requestAccessToken).toHaveBeenCalledTimes(1);
  });

  it('AC-18 with the token expired since the mailbox check, refuses to read until the next sign-in', async () => {
    const google = installFakeGoogle(['old', 'new']);
    const gmail = installFakeGmail({ mails });
    const reader = createGmailReader({ clientId: 'c' });
    await reader.signedInMailbox();
    vi.setSystemTime(Date.now() + 3600 * 1000);

    const error = await failure(readInto([], reader.read(search)));
    const requestsWhileExpired = google.requestAccessToken.mock.calls.length;
    await reader.signedInMailbox();

    expect(error.kind).toBe(GmailErrorKind.SignInExpired);
    expect(requestsWhileExpired).toBe(1);
    expect(gmail.calls.at(-1)?.authorization).toBe('Bearer new');
  });

  it('AC-18 with another sign-in made during a read, does not continue in the other mailbox', async () => {
    installFakeGoogle(['old', 'new']);
    const gmail = installFakeGmail({ mails });
    const reader = createGmailReader({ clientId: 'c' });
    const messages = reader.read(search);
    await messages.next();
    vi.setSystemTime(Date.now() + 3600 * 1000);
    await reader.signedInMailbox();
    const callsBefore = gmail.calls.length;

    const error = await failure(messages.next());

    expect(error.kind).toBe(GmailErrorKind.SignInExpired);
    expect(gmail.calls).toHaveLength(callsBefore);
  });
});
