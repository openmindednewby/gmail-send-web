import { GmailErrorKind } from './GmailErrorKind';
import { GmailSendError } from './GmailSendError';

const MAILBOX_URL = 'https://gmail.googleapis.com/gmail/v1/users/me';
const UNAUTHORIZED = 401;
const FIRST_SERVER_ERROR = 500;
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

export interface GmailAccess {
  getToken: () => Promise<string>;
  forgetToken: () => void;
  requestTimeoutMs?: number;
}

export interface GmailFailureTexts {
  noAnswer: () => GmailSendError;
  refused: string;
}

interface GmailReply {
  ok: boolean;
  status: number;
  body: unknown;
}

function parseBody(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function reasonIn(body: unknown): string {
  return (body as { error?: { message?: string } } | null)?.error?.message ?? 'no reason given';
}

export class GmailRequests {
  constructor(
    private readonly access: GmailAccess,
    private readonly failures: GmailFailureTexts,
  ) {}

  get<T>(path: string): Promise<Partial<T>> {
    return this.call<T>(path, { method: 'GET' });
  }

  post<T>(path: string, body: unknown): Promise<Partial<T>> {
    return this.call<T>(path, { method: 'POST', body: JSON.stringify(body) });
  }

  private async call<T>(path: string, init: RequestInit): Promise<Partial<T>> {
    const { ok, status, body } = await this.fetchReply(path, init, await this.access.getToken());
    if (status === UNAUTHORIZED) {
      this.access.forgetToken();
      throw new GmailSendError(GmailErrorKind.SignInExpired, 'The Google sign-in has expired', status);
    }
    if (status >= FIRST_SERVER_ERROR) {
      throw this.failures.noAnswer();
    }
    if (!ok) {
      throw new GmailSendError(GmailErrorKind.Rejected, `${this.failures.refused}: ${reasonIn(body)}`, status);
    }
    if (body === null) {
      throw this.failures.noAnswer();
    }
    return body as Partial<T>;
  }

  private async fetchReply(path: string, init: RequestInit, token: string): Promise<GmailReply> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.access.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(`${MAILBOX_URL}${path}`, {
        ...init,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        signal: controller.signal,
      });
      const text = await response.text();
      return { ok: response.ok, status: response.status, body: parseBody(text) };
    } catch {
      throw this.failures.noAnswer();
    } finally {
      clearTimeout(timer);
    }
  }
}
