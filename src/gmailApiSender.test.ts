import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GmailErrorKind } from './GmailErrorKind';
import { createGmailApiSender } from './gmailClient';
import type { GmailApiSender } from './gmailClient';
import { installFetch, installHangingFetch, jsonReply } from './testing/fakeGoogle';
import { failure, message } from './testing/senderFixtures';

const SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
const REQUEST_TIMEOUT_MS = 1_000;

interface SenderUnderTest {
  send: GmailApiSender['send'];
  forgetToken: ReturnType<typeof vi.fn>;
}

function senderWith(token: string): SenderUnderTest {
  const forgetToken = vi.fn();
  const sender = createGmailApiSender({
    getToken: () => Promise.resolve(token),
    forgetToken,
    requestTimeoutMs: REQUEST_TIMEOUT_MS,
  });
  return { send: sender.send, forgetToken };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('createGmailApiSender send', () => {
  it('with Gmail accepting the message, posts the supplied token to users.messages.send and returns its id', async () => {
    const fetchFake = installFetch(jsonReply(200, { id: 'gmail-id-9' }));

    const result = await senderWith('node-token').send(message);

    const [url, init] = fetchFake.mock.calls[0] as [string, { method: string; headers: Record<string, string> }];
    expect(result).toEqual({ messageId: 'gmail-id-9' });
    expect(url).toBe(SEND_URL);
    expect(init.method).toBe('POST');
    expect(init.headers['Authorization']).toBe('Bearer node-token');
  });

  it('with a 401 reply, forgets the token and gives SignInExpired', async () => {
    installFetch(jsonReply(401, {}));
    const { send, forgetToken } = senderWith('t');

    const error = await failure(send(message));

    expect(error.kind).toBe(GmailErrorKind.SignInExpired);
    expect(forgetToken).toHaveBeenCalledTimes(1);
  });

  it('with a 400 reply, gives Rejected with the Google reason and keeps the token', async () => {
    installFetch(jsonReply(400, { error: { message: 'Invalid To header' } }));
    const { send, forgetToken } = senderWith('t');

    const error = await failure(send(message));

    expect(error.kind).toBe(GmailErrorKind.Rejected);
    expect(error.message).toContain('Invalid To header');
    expect(forgetToken).not.toHaveBeenCalled();
  });

  it('with a 503 reply, gives UnknownOutcome', async () => {
    installFetch(jsonReply(503, {}));

    const error = await failure(senderWith('t').send(message));

    expect(error.kind).toBe(GmailErrorKind.UnknownOutcome);
  });

  it('with Gmail never answering, aborts at the time limit and gives UnknownOutcome', async () => {
    installHangingFetch();
    const pending = failure(senderWith('t').send(message));

    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);

    expect((await pending).kind).toBe(GmailErrorKind.UnknownOutcome);
  });

  it('with getToken rejecting, makes no Gmail call', async () => {
    const fetchFake = installFetch(jsonReply(200, { id: 'x' }));
    const sender = createGmailApiSender({
      getToken: () => Promise.reject(new Error('run invoice gmail-login')),
      forgetToken: vi.fn(),
    });

    const outcome = sender.send(message);

    await expect(outcome).rejects.toThrow('run invoice gmail-login');
    expect(fetchFake).not.toHaveBeenCalled();
  });
});
