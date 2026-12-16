import { asciiToBase64Url } from './base64';
import { GmailErrorKind } from './GmailErrorKind';
import { GmailRequests } from './gmailRequest';
import type { GmailAccess } from './gmailRequest';
import { GmailSendError } from './GmailSendError';
import { createTokenSource } from './GoogleTokenSource';
import type { GoogleSignInOptions } from './GoogleTokenSource';
import type { MailMessage, MailSendResult } from './mailTypes';
import { buildMimeMessage } from './mime';

const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
const UNKNOWN_OUTCOME_TEXT = 'The mail may have been sent; check the Gmail Sent folder before retrying';

export interface GmailSenderOptions extends GoogleSignInOptions {
  requestTimeoutMs?: number;
}

export type GmailApiSenderOptions = GmailAccess;

export interface GmailApiSender {
  send: (message: MailMessage) => Promise<MailSendResult>;
}

export interface GmailSender {
  prepare: () => Promise<void>;
  send: (message: MailMessage) => Promise<MailSendResult>;
}

function unknownOutcome(): GmailSendError {
  return new GmailSendError(GmailErrorKind.UnknownOutcome, UNKNOWN_OUTCOME_TEXT);
}

/** Creates a sender over a caller-supplied token, for Node or any host without the Google Identity script. */
export function createGmailApiSender(options: GmailApiSenderOptions): GmailApiSender {
  const requests = new GmailRequests(options, { noAnswer: unknownOutcome, refused: 'Gmail rejected the message' });
  return {
    send: async (message): Promise<MailSendResult> => {
      const raw = asciiToBase64Url(buildMimeMessage(message));
      const { id } = await requests.post<{ id: string }>('/messages/send', { raw });
      if (id === undefined) {
        throw unknownOutcome();
      }
      return { messageId: id };
    },
  };
}

/** Creates a sender that signs in with only the gmail.send scope and keeps its token in memory. */
export function createGmailSender(options: GmailSenderOptions): GmailSender {
  const tokens = createTokenSource(options, { scope: GMAIL_SEND_SCOPE });
  const api = createGmailApiSender({
    getToken: () => tokens.getToken(),
    forgetToken: () => tokens.forget(),
    requestTimeoutMs: options.requestTimeoutMs,
  });
  return { prepare: () => tokens.prepare(), send: api.send };
}
