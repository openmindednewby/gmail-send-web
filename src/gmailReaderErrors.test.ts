import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GmailErrorKind } from './GmailErrorKind';
import { createGmailReader } from './gmailReader';
import type { ReceivedMessage } from './readerTypes';
import { filePart, installFakeGmail, mail, readInto, search } from './testing/fakeGmail';
import { installFakeGoogle, installHangingFetch, jsonReply } from './testing/fakeGoogle';
import { failure } from './testing/senderFixtures';

const mails = [mail('m1', [filePart('1', 'a.pdf', 'application/pdf')]), mail('m2', [])];

function dropped(): never {
  throw new TypeError('Failed to fetch');
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('createGmailReader read failures', () => {
  it('AC-23 with the sign-in closed, gives SignInExpired and reads nothing', async () => {
    const google = installFakeGoogle();
    google.answer = (config): void => config.error_callback({ type: 'popup_closed', message: 'm' });
    const gmail = installFakeGmail({ mails });

    const error = await failure(readInto([], createGmailReader({ clientId: 'c' }).read(search)));

    expect(error.kind).toBe(GmailErrorKind.SignInExpired);
    expect(gmail.calls).toHaveLength(0);
  });

  it('AC-23 with the connection dropping midway, keeps what was delivered and a retry gives the same ids', async () => {
    installFakeGoogle();
    const gmail = installFakeGmail({ mails, replyTo: { '/messages/m2': dropped } });
    const reader = createGmailReader({ clientId: 'c' });
    const kept: ReceivedMessage[] = [];

    const error = await failure(readInto(kept, reader.read(search)));
    gmail.replyTo = {};
    const retried = await readInto([], reader.read(search));

    expect(error.kind).toBe(GmailErrorKind.Network);
    expect(kept.map(({ id }) => id)).toEqual(['m1']);
    expect(retried.map(({ id }) => id)).toEqual(['m1', 'm2']);
    expect(retried[0]).toEqual(kept[0]);
  });

  it('AC-23 with a 401 midway, gives SignInExpired and the retry signs in again', async () => {
    const google = installFakeGoogle(['old', 'new']);
    const gmail = installFakeGmail({ mails, replyTo: { '/messages/m2': () => jsonReply(401, {}) } });
    const reader = createGmailReader({ clientId: 'c' });

    const error = await failure(readInto([], reader.read(search)));
    gmail.replyTo = {};
    await readInto([], reader.read(search));

    expect(error.kind).toBe(GmailErrorKind.SignInExpired);
    expect(google.requestAccessToken).toHaveBeenCalledTimes(2);
    expect(gmail.calls.at(-1)?.authorization).toBe('Bearer new');
  });

  it('AC-23 with a 403 reply, gives Rejected with the Google reason', async () => {
    installFakeGoogle();
    installFakeGmail({ replyTo: { '/messages': () => jsonReply(403, { error: { message: 'Quota exceeded' } }) } });

    const error = await failure(readInto([], createGmailReader({ clientId: 'c' }).read(search)));

    expect(error).toMatchObject({ kind: GmailErrorKind.Rejected, status: 403 });
    expect(error.message).toContain('Quota exceeded');
  });

  it.each([
    ['a 503 list', '/messages', (): unknown => jsonReply(503, {})],
    ['an unreadable list', '/messages', (): unknown => ({ ok: true, status: 200, text: () => Promise.resolve('<p>') })],
    ['an attachment without data', '/messages/m1/attachments/att-1', (): unknown => jsonReply(200, { size: 3 })],
    ['a damaged attachment', '/messages/m1/attachments/att-1', (): unknown => jsonReply(200, { data: '*' })],
  ])('AC-23 with %s, gives Network instead of an empty or broken result', async (_name, path, reply) => {
    installFakeGoogle();
    installFakeGmail({ mails, replyTo: { [path]: reply } });
    const kept: ReceivedMessage[] = [];

    const error = await failure(readInto(kept, createGmailReader({ clientId: 'c' }).read(search)));

    expect(error.kind).toBe(GmailErrorKind.Network);
    expect(kept).toEqual([]);
  });

  it('AC-23 with Gmail never answering, aborts at the time limit and gives Network', async () => {
    installFakeGoogle();
    installHangingFetch();
    const reader = createGmailReader({ clientId: 'c', requestTimeoutMs: 700 });
    const pending = failure(readInto([], reader.read(search)));

    await vi.advanceTimersByTimeAsync(700);

    expect((await pending).kind).toBe(GmailErrorKind.Network);
  });
});
