import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GmailErrorKind } from './GmailErrorKind';
import { createGmailSender } from './gmailClient';
import {
  createFakeGoogle,
  installFakeDocument,
  installFakeGoogle,
  installFetch,
  jsonReply,
  oauth2Of,
} from './testing/fakeGoogle';
import { failure, message } from './testing/senderFixtures';

const SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';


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
    const subject = 'Quarterly statement';

    await createGmailSender({ clientId: 'c' }).send({ ...message, subject });

    const raw = sentRaw(fetchFake);
    expect(raw).not.toMatch(/[+/=]/);
    expect(Buffer.from(raw, 'base64url').toString('utf8')).toContain('Subject: Quarterly statement\r\n');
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

  it('with the script failing to load, gives a network error and removes the failed script', async () => {
    const scripts = installFakeDocument();
    const sending = failure(createGmailSender({ clientId: 'c' }).send(message));
    await vi.advanceTimersByTimeAsync(0);

    scripts[0]?.onerror?.();

    expect((await sending).kind).toBe(GmailErrorKind.Network);
    expect(scripts[0]?.remove).toHaveBeenCalled();
  });

  it('after the script failed to load, the next send loads it again', async () => {
    const scripts = installFakeDocument();
    const sender = createGmailSender({ clientId: 'c' });
    const first = failure(sender.send(message));
    await vi.advanceTimersByTimeAsync(0);
    scripts[0]?.onerror?.();
    await first;

    void failure(sender.send(message));
    await vi.advanceTimersByTimeAsync(0);

    expect(scripts).toHaveLength(2);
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
