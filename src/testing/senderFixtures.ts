import type { GmailSendError } from '../GmailSendError';
import type { MailMessage } from '../mailTypes';

export const message: MailMessage = {
  from: { email: 'me@example.com' },
  to: [{ email: 'client@example.com' }],
  subject: 'Invoice',
  body: 'Hello',
  attachments: [],
};

export function failure(promise: Promise<unknown>): Promise<GmailSendError> {
  return promise.then(
    () => {
      throw new Error('expected a rejection');
    },
    (error: GmailSendError) => error,
  );
}
