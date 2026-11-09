import { vi } from 'vitest';

interface TokenConfig {
  client_id: string;
  scope: string;
  callback: (response: Record<string, unknown>) => void;
  error_callback: (error: { type: string; message: string }) => void;
}

export interface FakeGoogle {
  initTokenClient: ReturnType<typeof vi.fn>;
  requestAccessToken: ReturnType<typeof vi.fn>;
  answer: (config: TokenConfig) => void;
  config: () => TokenConfig;
}

export interface FakeScript {
  src: string;
  async: boolean;
  onload: (() => void) | null;
  onerror: (() => void) | null;
  remove: ReturnType<typeof vi.fn>;
}

export function oauth2Of(fake: FakeGoogle): unknown {
  return { accounts: { oauth2: { initTokenClient: fake.initTokenClient } } };
}

export function createFakeGoogle(tokens: string[] = ['token-1'], expiresIn = 3600): FakeGoogle {
  const remaining = [...tokens];
  const fake: FakeGoogle = {
    initTokenClient: vi.fn((config: TokenConfig) => {
      fake.config = (): TokenConfig => config;
      return { requestAccessToken: fake.requestAccessToken };
    }),
    requestAccessToken: vi.fn(() => {
      queueMicrotask(() => fake.answer(fake.config()));
    }),
    answer: (config) => config.callback({ access_token: remaining.shift(), expires_in: expiresIn }),
    config: () => {
      throw new Error('no token client yet');
    },
  };
  return fake;
}

export function installFakeGoogle(tokens?: string[], expiresIn?: number): FakeGoogle {
  const fake = createFakeGoogle(tokens, expiresIn);
  vi.stubGlobal('google', oauth2Of(fake));
  return fake;
}

export function installFakeDocument(): FakeScript[] {
  const scripts: FakeScript[] = [];
  vi.stubGlobal('document', {
    createElement: () => ({ src: '', async: false, onload: null, onerror: null, remove: vi.fn() }),
    head: { appendChild: (script: FakeScript) => scripts.push(script) },
  });
  return scripts;
}

export function jsonReply(status: number, body: unknown): { ok: boolean; status: number; text: () => Promise<string> } {
  return { ok: status >= 200 && status < 300, status, text: () => Promise.resolve(JSON.stringify(body)) };
}

export function installFetch(...replies: unknown[]): ReturnType<typeof vi.fn> {
  const remaining = [...replies];
  const fetchFake = vi.fn(() => Promise.resolve(remaining.shift()));
  vi.stubGlobal('fetch', fetchFake);
  return fetchFake;
}

export function installHangingFetch(): ReturnType<typeof vi.fn> {
  const fetchFake = vi.fn(
    (_url: string, init: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')));
      }),
  );
  vi.stubGlobal('fetch', fetchFake);
  return fetchFake;
}
