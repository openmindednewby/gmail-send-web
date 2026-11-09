import { asciiToBase64Url } from './base64';
import { GmailErrorKind } from './GmailErrorKind';
import { GmailSendError } from './GmailSendError';
import { GoogleTokenSource } from './GoogleTokenSource';
import type { MailMessage, MailSendResult } from './mailTypes';
import { buildMimeMessage } from './mime';

const SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
const UNAUTHORIZED = 401;
const UNKNOWN_OUTCOME_TEXT = 'The mail may have been sent; check the Gmail Sent folder before retrying';
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_SCRIPT_TIMEOUT_MS = 15_000;
const DEFAULT_SIGN_IN_TIMEOUT_MS = 180_000;

export interface GmailSenderOptions {
  clientId: string;
  requestTimeoutMs?: number;
  scriptTimeoutMs?: number;
  signInTimeoutMs?: number;
}

export interface GmailSender {
  prepare: () => Promise<void>;
  send: (message: MailMessage) => Promise<MailSendResult>;
}

interface GmailReplyBody {
  id?: string;
  error?: { message?: string };
}

interface GmailReply {
  ok: boolean;
  status: number;
  body: GmailReplyBody;
}

function parseBody(text: string): GmailReplyBody {
  try {
    return (JSON.parse(text) as GmailReplyBody | null) ?? {};
  } catch {
    return {};
  }
}

function unknownOutcome(): GmailSendError {
  return new GmailSendError(GmailErrorKind.UnknownOutcome, UNKNOWN_OUTCOME_TEXT);
}

async function postRaw(raw: string, token: string, timeoutMs: number): Promise<GmailReply> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response | undefined;
  try {
    response = await fetch(SEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw }),
      signal: controller.signal,
    });
    const text = await response.text();
    return { ok: response.ok, status: response.status, body: parseBody(text) };
  } catch {
    if (response !== undefined || controller.signal.aborted) {
      throw unknownOutcome();
    }
    throw new GmailSendError(GmailErrorKind.Network, 'Could not reach Gmail');
  } finally {
    clearTimeout(timer);
  }
}

function resultOf(reply: GmailReply, tokens: GoogleTokenSource): MailSendResult {
  if (reply.status === UNAUTHORIZED) {
    tokens.forget();
    throw new GmailSendError(GmailErrorKind.SignInExpired, 'The Google sign-in has expired', reply.status);
  }
  if (!reply.ok) {
    const reason = reply.body.error?.message ?? 'no reason given';
    throw new GmailSendError(GmailErrorKind.Rejected, `Gmail rejected the message: ${reason}`, reply.status);
  }
  if (reply.body.id === undefined) {
    throw unknownOutcome();
  }
  return { messageId: reply.body.id };
}

/** Creates a sender that signs in with only the gmail.send scope and keeps its token in memory. */
export function createGmailSender(options: GmailSenderOptions): GmailSender {
  const requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const tokens = new GoogleTokenSource(options.clientId, {
    scriptTimeoutMs: options.scriptTimeoutMs ?? DEFAULT_SCRIPT_TIMEOUT_MS,
    signInTimeoutMs: options.signInTimeoutMs ?? DEFAULT_SIGN_IN_TIMEOUT_MS,
  });
  return {
    prepare: () => tokens.prepare(),
    send: async (message): Promise<MailSendResult> => {
      const raw = asciiToBase64Url(buildMimeMessage(message));
      const token = await tokens.getToken();
      return resultOf(await postRaw(raw, token, requestTimeoutMs), tokens);
    },
  };
}
