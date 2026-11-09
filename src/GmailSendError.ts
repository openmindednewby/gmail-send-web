import type { GmailErrorKind } from './GmailErrorKind';

export class GmailSendError extends Error {
  readonly kind: GmailErrorKind;
  readonly status?: number;

  constructor(kind: GmailErrorKind, message: string, status?: number) {
    super(message);
    this.name = 'GmailSendError';
    this.kind = kind;
    this.status = status;
  }
}
