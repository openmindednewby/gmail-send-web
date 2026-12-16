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

function headersFor(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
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

  get<T>(path: string, extraTimeoutMs = 0): Promise<Partial<T>> {
    return this.call<T>(path, { method: 'GET' }, extraTimeoutMs);
  }

  post<T>(path: string, body: unknown): Promise<Partial<T>> {
    return this.call<T>(path, { method: 'POST', body: JSON.stringify(body) });
  }

  private async call<T>(path: string, init: RequestInit, extraTimeoutMs = 0): Promise<Partial<T>> {
    const token = await this.access.getToken();
    const timeoutMs = (this.access.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS) + extraTimeoutMs;
    const { ok, status, body } = await this.fetchReply(path, { ...init, headers: headersFor(token) }, timeoutMs);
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

  private async fetchReply(path: string, init: RequestInit, timeoutMs: number): Promise<GmailReply> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${MAILBOX_URL}${path}`, { ...init, signal: controller.signal });
      const text = await response.text();
      return { ok: response.ok, status: response.status, body: parseBody(text) };
    } catch {
      throw this.failures.noAnswer();
    } finally {
      clearTimeout(timer);
    }
  }
}
