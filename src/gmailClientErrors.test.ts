import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GmailErrorKind } from './GmailErrorKind';
import { GmailSendError } from './GmailSendError';
import { createGmailSender } from './gmailClient';
import { installFakeGoogle, installFetch, installHangingFetch, jsonReply } from './testing/fakeGoogle';
import { failure, message } from './testing/senderFixtures';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('createGmailSender sign-in errors', () => {
  it.each([
    ['popup_failed_to_open', GmailErrorKind.PopupBlocked],
    ['popup_closed', GmailErrorKind.SignInExpired],
    ['unknown', GmailErrorKind.Rejected],
  ])('with Google reporting %s, gives kind %s', async (type, kind) => {
    const google = installFakeGoogle();
    google.answer = (config): void => config.error_callback({ type, message: 'm' });

    const error = await failure(createGmailSender({ clientId: 'c' }).send(message));

    expect(error).toBeInstanceOf(GmailSendError);
    expect(error.kind).toBe(kind);
  });

  it('with the user refusing consent, is rejected', async () => {
    const google = installFakeGoogle();
    google.answer = (config): void => config.callback({ error: 'access_denied' });

    const error = await failure(createGmailSender({ clientId: 'c' }).send(message));

    expect(error.kind).toBe(GmailErrorKind.Rejected);
  });

  it('with Google never answering the sign-in, gives expired sign-in at its time limit', async () => {
    const google = installFakeGoogle();
    google.answer = (): void => undefined;
    const sending = failure(createGmailSender({ clientId: 'c', signInTimeoutMs: 900 }).send(message));

    await vi.advanceTimersByTimeAsync(900);

    expect((await sending).kind).toBe(GmailErrorKind.SignInExpired);
  });

  it('with a failed sign-in, the next send can sign in again', async () => {
    const google = installFakeGoogle(['token-b']);
    const realAnswer = google.answer;
    google.answer = (config): void => config.error_callback({ type: 'popup_closed', message: 'm' });
    installFetch(jsonReply(200, { id: 'after-retry' }));
    const sender = createGmailSender({ clientId: 'c' });
    await failure(sender.send(message));
    google.answer = realAnswer;

    const result = await sender.send(message);

    expect(result).toEqual({ messageId: 'after-retry' });
  });
});

describe('createGmailSender request errors', () => {
  it('with Gmail answering 401, gives expired sign-in', async () => {
    installFakeGoogle(['stale']);
    installFetch(jsonReply(401, {}));

    const error = await failure(createGmailSender({ clientId: 'c' }).send(message));

    expect(error.kind).toBe(GmailErrorKind.SignInExpired);
  });

  it('after Gmail answered 401, the next send asks for a new token', async () => {
    const google = installFakeGoogle(['stale', 'fresh']);
    const fetchFake = installFetch(jsonReply(401, {}), jsonReply(200, { id: 'm' }));
    const sender = createGmailSender({ clientId: 'c' });
    await failure(sender.send(message));

    await sender.send(message);

    const init = fetchFake.mock.calls[1]?.[1] as { headers: Record<string, string> };
    expect(google.requestAccessToken).toHaveBeenCalledTimes(2);
    expect(init.headers['Authorization']).toBe('Bearer fresh');
  });

  it('with Gmail answering 403, is rejected with the status and Google message', async () => {
    installFakeGoogle();
    installFetch(jsonReply(403, { error: { message: 'Daily limit exceeded' } }));

    const error = await failure(createGmailSender({ clientId: 'c' }).send(message));

    expect(error.kind).toBe(GmailErrorKind.Rejected);
    expect(error.status).toBe(403);
    expect(error.message).toContain('Daily limit exceeded');
  });

  it('with a 502 reply, reports an unknown outcome', async () => {
    installFakeGoogle();
    installFetch({ ok: false, status: 502, text: () => Promise.resolve('<html>') });

    const error = await failure(createGmailSender({ clientId: 'c' }).send(message));

    expect(error.kind).toBe(GmailErrorKind.UnknownOutcome);
  });

  it('with a 400 reply that is not JSON, stays rejected with its status', async () => {
    installFakeGoogle();
    installFetch({ ok: false, status: 400, text: () => Promise.resolve('<html>') });

    const error = await failure(createGmailSender({ clientId: 'c' }).send(message));

    expect(error.kind).toBe(GmailErrorKind.Rejected);
    expect(error.status).toBe(400);
  });

  it('with a 200 reply that has no id, reports an unknown outcome pointing to the Sent folder', async () => {
    installFakeGoogle();
    installFetch(jsonReply(200, {}));

    const error = await failure(createGmailSender({ clientId: 'c' }).send(message));

    expect(error.kind).toBe(GmailErrorKind.UnknownOutcome);
    expect(error.message).toContain('Sent folder');
  });

  it('with the reply body failing to read, reports an unknown outcome', async () => {
    installFakeGoogle();
    installFetch({ ok: true, status: 200, text: () => Promise.reject(new TypeError('connection lost')) });

    const error = await failure(createGmailSender({ clientId: 'c' }).send(message));

    expect(error.kind).toBe(GmailErrorKind.UnknownOutcome);
  });

  it('with a 400 reply that has no id, stays rejected', async () => {
    installFakeGoogle();
    installFetch(jsonReply(400, {}));

    const error = await failure(createGmailSender({ clientId: 'c' }).send(message));

    expect(error.kind).toBe(GmailErrorKind.Rejected);
    expect(error.status).toBe(400);
  });

  it('with fetch failing, reports an unknown outcome', async () => {
    installFakeGoogle();
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))));

    const error = await failure(createGmailSender({ clientId: 'c' }).send(message));

    expect(error.kind).toBe(GmailErrorKind.UnknownOutcome);
  });

  it('with Gmail never answering, aborts at the time limit and reports an unknown outcome', async () => {
    installFakeGoogle();
    const fetchFake = installHangingFetch();
    const sending = failure(createGmailSender({ clientId: 'c', requestTimeoutMs: 1200 }).send(message));
    await vi.advanceTimersByTimeAsync(1199);
    const signal = (fetchFake.mock.calls[0]?.[1] as { signal: AbortSignal }).signal;
    const abortedEarly = signal.aborted;

    await vi.advanceTimersByTimeAsync(1);

    expect(abortedEarly).toBe(false);
    expect(signal.aborted).toBe(true);
    expect((await sending).kind).toBe(GmailErrorKind.UnknownOutcome);
  });
});
