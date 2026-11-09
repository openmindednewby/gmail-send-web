import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GmailErrorKind } from './GmailErrorKind';
import { GmailSendError } from './GmailSendError';
import { createGmailSender } from './gmailClient';
import type { MailMessage } from './mailTypes';
import {
  createFakeGoogle,
  installFakeDocument,
  installFakeGoogle,
  installFetch,
  installHangingFetch,
  jsonReply,
  oauth2Of,
} from './testing/fakeGoogle';

const SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
const message: MailMessage = {
  from: { email: 'me@example.com' },
  to: [{ email: 'client@example.com' }],
  subject: 'Invoice',
  body: 'Hello',
  attachments: [],
};

function failure(promise: Promise<unknown>): Promise<GmailSendError> {
  return promise.then(
    () => {
      throw new Error('expected a rejection');
    },
    (error: GmailSendError) => error,
  );
}

function sentRaw(fetchFake: ReturnType<typeof vi.fn>): string {
  const init = fetchFake.mock.calls[0]?.[1] as { body: string };
  return (JSON.parse(init.body) as { raw: string }).raw;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('createGmailSender send', () => {
  it('with no token yet, asks Google only for the gmail.send scope with the given client id', async () => {
    const google = installFakeGoogle();
    installFetch(jsonReply(200, { id: 'm-1' }));

    await createGmailSender({ clientId: 'client-a' }).send(message);

    expect(google.config().scope).toBe('https://www.googleapis.com/auth/gmail.send');
    expect(google.config().client_id).toBe('client-a');
  });

  it('with Gmail accepting the message, posts the bearer token to users.messages.send and returns its id', async () => {
    installFakeGoogle(['token-a']);
    const fetchFake = installFetch(jsonReply(200, { id: 'gmail-id-7' }));

    const result = await createGmailSender({ clientId: 'c' }).send(message);

    const [url, init] = fetchFake.mock.calls[0] as [string, { method: string; headers: Record<string, string> }];
    expect(result).toEqual({ messageId: 'gmail-id-7' });
    expect(url).toBe(SEND_URL);
    expect(init.method).toBe('POST');
    expect(init.headers['Authorization']).toBe('Bearer token-a');
  });

  it('with a message, sends it as url-safe base64 of the MIME text', async () => {
    installFakeGoogle();
    const fetchFake = installFetch(jsonReply(200, { id: 'm' }));

    await createGmailSender({ clientId: 'c' }).send(message);

    const raw = sentRaw(fetchFake);
    expect(raw).not.toMatch(/[+/=]/);
    expect(Buffer.from(raw, 'base64url').toString('utf8')).toContain('Subject: Invoice\r\n');
  });

  it('with a live token, a second send does not ask Google again', async () => {
    const google = installFakeGoogle();
    installFetch(jsonReply(200, { id: '1' }), jsonReply(200, { id: '2' }));
    const sender = createGmailSender({ clientId: 'c' });
    await sender.send(message);

    await sender.send(message);

    expect(google.requestAccessToken).toHaveBeenCalledTimes(1);
  });

  it('with the token past its lifetime, the next send asks Google for a new one', async () => {
    const google = installFakeGoogle(['old', 'new'], 3600);
    const fetchFake = installFetch(jsonReply(200, { id: '1' }), jsonReply(200, { id: '2' }));
    const sender = createGmailSender({ clientId: 'c' });
    await sender.send(message);
    vi.setSystemTime(Date.now() + 3600 * 1000);

    await sender.send(message);

    const init = fetchFake.mock.calls[1]?.[1] as { headers: Record<string, string> };
    expect(google.requestAccessToken).toHaveBeenCalledTimes(2);
    expect(init.headers['Authorization']).toBe('Bearer new');
  });

  it('with two sends at once, makes one token request', async () => {
    const google = installFakeGoogle();
    installFetch(jsonReply(200, { id: '1' }), jsonReply(200, { id: '2' }));
    const sender = createGmailSender({ clientId: 'c' });

    await Promise.all([sender.send(message), sender.send(message)]);

    expect(google.requestAccessToken).toHaveBeenCalledTimes(1);
  });

  it('with a token granted, writes nothing to browser storage or cookies', async () => {
    installFakeGoogle(['secret-token']);
    installFetch(jsonReply(200, { id: 'm' }));
    const setItem = vi.fn();
    const cookieWrite = vi.fn();
    vi.stubGlobal('localStorage', { setItem });
    vi.stubGlobal('sessionStorage', { setItem });
    vi.stubGlobal('document', {
      set cookie(value: string) {
        cookieWrite(value);
      },
    });

    await createGmailSender({ clientId: 'c' }).send(message);

    expect(setItem).not.toHaveBeenCalled();
    expect(cookieWrite).not.toHaveBeenCalled();
  });

  it('with an invalid address, is rejected without opening a sign-in', async () => {
    const google = installFakeGoogle();
    const fetchFake = installFetch();

    const error = await failure(
      createGmailSender({ clientId: 'c' }).send({ ...message, to: [{ email: 'not an address' }] }),
    );

    expect(error.kind).toBe(GmailErrorKind.Rejected);
    expect(google.requestAccessToken).not.toHaveBeenCalled();
    expect(fetchFake).not.toHaveBeenCalled();
  });
});

describe('createGmailSender script loading', () => {
  it('with the sender only created, loads nothing', () => {
    const scripts = installFakeDocument();

    createGmailSender({ clientId: 'c' });

    expect(scripts).toHaveLength(0);
  });

  it('with the library missing on the first send, loads the Google script then sends', async () => {
    const scripts = installFakeDocument();
    const google = createFakeGoogle();
    installFetch(jsonReply(200, { id: 'm-9' }));
    const sending = createGmailSender({ clientId: 'c' }).send(message);
    await vi.advanceTimersByTimeAsync(0);
    vi.stubGlobal('google', oauth2Of(google));

    scripts[0]?.onload?.();

    expect(await sending).toEqual({ messageId: 'm-9' });
    expect(scripts).toHaveLength(1);
    expect(scripts[0]?.src).toBe('https://accounts.google.com/gsi/client');
  });

  it('with the script failing to load, gives a network error and the next send tries again', async () => {
    const scripts = installFakeDocument();
    const sender = createGmailSender({ clientId: 'c' });
    const first = failure(sender.send(message));
    await vi.advanceTimersByTimeAsync(0);
    scripts[0]?.onerror?.();
    const error = await first;

    const second = failure(sender.send(message));

    await vi.advanceTimersByTimeAsync(0);
    scripts[1]?.onerror?.();
    await second;
    expect(error.kind).toBe(GmailErrorKind.Network);
    expect(scripts).toHaveLength(2);
    expect(scripts[0]?.remove).toHaveBeenCalled();
  });

  it('with the script never answering, gives a network error at its time limit', async () => {
    installFakeDocument();
    const sending = failure(createGmailSender({ clientId: 'c', scriptTimeoutMs: 500 }).send(message));

    await vi.advanceTimersByTimeAsync(500);

    expect((await sending).kind).toBe(GmailErrorKind.Network);
  });

  it('with prepare called, loads the script without asking for a token', async () => {
    const scripts = installFakeDocument();
    const google = createFakeGoogle();
    const preparing = createGmailSender({ clientId: 'c' }).prepare();
    await vi.advanceTimersByTimeAsync(0);
    vi.stubGlobal('google', oauth2Of(google));

    scripts[0]?.onload?.();

    await preparing;
    expect(scripts).toHaveLength(1);
    expect(google.requestAccessToken).not.toHaveBeenCalled();
  });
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
  it('with Gmail answering 401, gives expired sign-in and the next send asks for a new token', async () => {
    const google = installFakeGoogle(['stale', 'fresh']);
    const fetchFake = installFetch(jsonReply(401, {}), jsonReply(200, { id: 'm' }));
    const sender = createGmailSender({ clientId: 'c' });
    const error = await failure(sender.send(message));

    await sender.send(message);

    const init = fetchFake.mock.calls[1]?.[1] as { headers: Record<string, string> };
    expect(error.kind).toBe(GmailErrorKind.SignInExpired);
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

  it('with a reply that is not JSON, is rejected with its status', async () => {
    installFakeGoogle();
    installFetch({ ok: false, status: 502, text: () => Promise.resolve('<html>') });

    const error = await failure(createGmailSender({ clientId: 'c' }).send(message));

    expect(error.kind).toBe(GmailErrorKind.Rejected);
    expect(error.status).toBe(502);
  });

  it('with a 200 reply that has no id, is rejected', async () => {
    installFakeGoogle();
    installFetch(jsonReply(200, {}));

    const error = await failure(createGmailSender({ clientId: 'c' }).send(message));

    expect(error.kind).toBe(GmailErrorKind.Rejected);
  });

  it('with fetch failing, gives a network error', async () => {
    installFakeGoogle();
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))));

    const error = await failure(createGmailSender({ clientId: 'c' }).send(message));

    expect(error.kind).toBe(GmailErrorKind.Network);
  });

  it('with Gmail never answering, aborts at the time limit with a network error', async () => {
    installFakeGoogle();
    const fetchFake = installHangingFetch();
    const sending = failure(createGmailSender({ clientId: 'c', requestTimeoutMs: 1200 }).send(message));
    await vi.advanceTimersByTimeAsync(1199);
    const signal = (fetchFake.mock.calls[0]?.[1] as { signal: AbortSignal }).signal;
    const abortedEarly = signal.aborted;

    await vi.advanceTimersByTimeAsync(1);

    expect(abortedEarly).toBe(false);
    expect(signal.aborted).toBe(true);
    expect((await sending).kind).toBe(GmailErrorKind.Network);
  });
});
