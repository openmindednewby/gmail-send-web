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

## Setup

Create an OAuth client of type Web application in Google Cloud and list your origin. The page's Content-Security-Policy needs `https://accounts.google.com` and `https://gmail.googleapis.com`.

## Errors

`send` rejects with a `GmailSendError`. Its `kind` is a `GmailErrorKind`:

- `SignInExpired`: Gmail answered 401, or the sign-in was closed or ran out of time. Sending again signs in afresh.
- `PopupBlocked`: the browser blocked the Google popup.
- `Rejected`: Google refused it or an address is invalid. `status` holds the HTTP code when there is one.
- `Network`: the Google sign-in script could not be loaded, so nothing was sent. Send again.
- `UnknownOutcome`: the send request failed or timed out, Gmail answered 5xx, or the reply was unreadable or had no message id. The mail may have been sent, so check the Gmail Sent folder before retrying.

## Limits

Requests use the JSON `raw` form, so the encoded message must stay within Gmail's limit for that form. The token lives in a variable and is gone on reload.
