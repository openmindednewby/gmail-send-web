# @dloizides/gmail-send-web

Sends email from a browser page through the signed-in user's own Gmail. The message goes from the page to `gmail.googleapis.com`; no server of yours sees it.

```ts
import { createGmailSender } from '@dloizides/gmail-send-web';

const sender = createGmailSender({ clientId: 'your-id.apps.googleusercontent.com' });
await sender.prepare();

const { messageId } = await sender.send({
  from: { email: 'me@example.com', name: 'Dimitris' },
  to: [{ email: 'client@example.com' }],
  subject: 'Invoice 2026-001',
  body: 'Dear client,',
  attachments: [{ filename: '2026-001.pdf', contentType: 'application/pdf', bytes: pdfBytes }],
});
```

Call `prepare()` when the send screen opens: browsers block a sign-in popup that opens too long after the click, and otherwise the Google script loads in that gap.

## Reading receipts

```ts
import { createGmailReader } from '@dloizides/gmail-send-web';

const reader = createGmailReader({ clientId: 'your-id.apps.googleusercontent.com', mailbox: 'me@example.com' });
const usedMailbox = await reader.signedInMailbox();

for await (const message of reader.read({
  senders: ['billing@supplier.example'],
  recipients: ['me+receipts@example.com'],
  since: new Date('2026-11-05T00:00:00Z'),
})) {
  await save(message);
}
```

- The reader asks for `gmail.readonly` only and the sender for `gmail.send` only. Each has its own sign-in, and neither token carries the other's permission.
- `mailbox` is a hint: the user can still pick another account, so compare it with `signedInMailbox()`.
- `getToken()` returns the reader's `gmail.readonly` token for a caller that relays reads through its own server. It reuses a live token and signs in only when there is none or it has expired.
- `senders` and `recipients` take full addresses. Anything else, or no address at all, is refused before sign-in. Spam and trash are not searched.
- Long address lists are searched in several requests. A message found by more than one is given once.
- Messages arrive one at a time, so what you saved stays when a later one fails. One unreadable message does not stop the rest: `read` goes on and rejects at the end. Three in a row, a refusal for quota or permission, or an expired sign-in stop it at once.
- `failedAttachments` names files that could not be downloaded. Their message is still given, so do not record it as collected; read again to retry. The download time limit grows with the file size.
- `read` never signs in again once the sign-in has expired: it rejects with `SignInExpired`. Call `signedInMailbox()` from the next click, which signs in, then compare the mailbox again.
- `attachments` holds PDF, JPG and PNG files. `hasUsableAttachment` is false when the message has none, failed ones included.
- `message.id` plus `attachment.partId` identifies a file across reads. `inline` marks a picture shown in the text, which can be a logo or a photo sent from a phone.

## Setup

Create an OAuth client of type Web application in Google Cloud and list your origin. The page's Content-Security-Policy needs `https://accounts.google.com` and `https://gmail.googleapis.com`.

## Errors

`send` and the reader reject with a `GmailSendError`. Its `kind` is a `GmailErrorKind`:

- `SignInExpired`: Gmail answered 401, or the sign-in was closed or ran out of time. Sending again signs in afresh.
- `PopupBlocked`: the browser blocked the Google popup.
- `Rejected`: Google refused it or an address is invalid. `status` holds the HTTP code when there is one.
- `Network`: the Google sign-in script could not be loaded, so nothing was sent. Send again. From the reader it also covers a dropped connection, a timeout, a Gmail 5xx and an unreadable reply; read again.
- `UnknownOutcome` (sender only): the send request failed or timed out, Gmail answered 5xx, or the reply was unreadable or had no message id. The mail may have been sent, so check the Gmail Sent folder before retrying.

## Limits

Requests use the JSON `raw` form, so the encoded message must stay within Gmail's limit for that form. The token lives in a variable and is gone on reload.
