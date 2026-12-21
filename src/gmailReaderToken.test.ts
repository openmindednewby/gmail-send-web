import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGmailReader } from './gmailReader';
import { installFakeGmail, readInto, search } from './testing/fakeGmail';
import { installFakeGoogle } from './testing/fakeGoogle';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('GmailReader.getToken', () => {
  it('AC-14 with no token yet, signs in for the read-only scope and returns the token', async () => {
    const google = installFakeGoogle(['read-token']);

    const token = await createGmailReader({ clientId: 'c', mailbox: 'me@example.com' }).getToken();

    expect(token).toBe('read-token');
    expect(google.config()).toMatchObject({
      scope: 'https://www.googleapis.com/auth/gmail.readonly',
      include_granted_scopes: false,
      login_hint: 'me@example.com',
    });
  });

  it('AC-14 called twice in a row, reuses one token and asks Google once', async () => {
    const google = installFakeGoogle(['first-token', 'second-token']);
    const reader = createGmailReader({ clientId: 'c' });
    await reader.getToken();

    const again = await reader.getToken();

    expect(again).toBe('first-token');
    expect(google.requestAccessToken).toHaveBeenCalledTimes(1);
  });

  it('AC-14 after a read, returns the token the read signed in with and asks Google no more', async () => {
    const google = installFakeGoogle(['read-token', 'other-token']);
    installFakeGmail();
    const reader = createGmailReader({ clientId: 'c' });
    await readInto([], reader.read(search));

    const token = await reader.getToken();

    expect(token).toBe('read-token');
    expect(google.requestAccessToken).toHaveBeenCalledTimes(1);
  });

  it('AC-14 with the token expired, asks Google once more for a fresh one', async () => {
    const google = installFakeGoogle(['old-token', 'new-token'], 120);
    const reader = createGmailReader({ clientId: 'c' });
    await reader.getToken();
    vi.advanceTimersByTime(61_000);

    const token = await reader.getToken();

    expect(token).toBe('new-token');
    expect(google.requestAccessToken).toHaveBeenCalledTimes(2);
  });
});
