# Changelog

## 0.7.0

- `GmailReader.getToken()`: the reader's own `gmail.readonly` token, from the same sign-in `read` and `signedInMailbox` use. A live cached token is returned with no new prompt; Google is asked only when there is none or it has expired. For a caller that relays Gmail reads through its own server. Additive: the token source stays internal.

## 0.6.0

- `ReceivedMessage.text` and `ReceivedMessage.html`: the plain text and HTML body of a received mail, decoded by the part charset (UTF-8 when unnamed or unknown). Body parts are `text/plain` / `text/html` leaves with no filename and no `attachment` disposition; several are joined by a line break. A body Gmail holds as an attachment is downloaded with the same time limit as a file; a part over 2 MB, or one that cannot be read, is left out (empty string). Additive: no field renamed; attachments are read as before.

## 0.5.0

- `ReceivedMessage.senderVerified`: a quoted value that Gmail writes in `Authentication-Results` (`header.b="..."` holding a `/`, `smtp.mailfrom="bounces+...@..."`) no longer makes the whole header false. A quoted string with no `;`, `(`, `)`, `"` or backslash inside is read as one opaque token; any other quote or backslash still makes the header false. Measured on 97 real Gmail-received mails from stripe.com, mail.anthropic.com and email.anthropic.com: all now true; a From at anthropic.com with only a stripe.com signature stays false.

## 0.4.0

- `ReceivedMessage.senderVerified`: true only when Google's own `Authentication-Results` header (the top one, from `mx.google.com`) shows `dmarc=pass` for the From domain, or `dkim=pass` signed by the From domain or a parent of it. `dmarc=pass` needs `header.from` equal to the From domain. A header with a quote, a backslash, nested or unbalanced comments, a repeated or malformed property, or a `header.d` / `header.i` / `header.from` that is not a plain domain is false, as is a missing or failing result. Only dkim and dmarc results count. Read from the message already fetched; no extra request.

## 0.3.0

- `MailMessage.html` and `MailMessage.inlineImages`: with `html`, the body is sent as `multipart/alternative` (plain text, HTML) inside `multipart/related` with each inline image (`Content-ID`, `Content-Disposition: inline`); attachments follow as before. Without `html` the message is byte-for-byte unchanged. `escapeHtml(text)` escapes user text before a caller puts it in HTML.
- `createGmailReader({ clientId, mailbox })`: reads messages from given senders or to given recipients since a date, with their PDF, JPG and PNG attachments, through a `gmail.readonly` sign-in of its own. A file that cannot be downloaded is named in `failedAttachments`, and one bad message does not stop the rest.
- Sign-in no longer adds permissions granted earlier to a new token (`include_granted_scopes: false`), so the sender's token covers `gmail.send` only.

## 0.2.0

- `createGmailApiSender({ getToken, forgetToken })`: the same Gmail send, time limit and error kinds as `createGmailSender`, over a token the caller supplies, with no browser dependency (Node CLIs). `createGmailSender` now runs on it.
- `toGmailMessage`: converts a message with plain-string addresses and one attachment (`PlainMailMessage`) to `MailMessage`.

## 0.1.0

- `buildMimeMessage`: ASCII message text with RFC 2047 subject and names, RFC 2231 filenames, base64 body and attachments, CRLF line ends. Line breaks in header values cannot add headers.
- `createGmailSender({ clientId })`: sends through `users.messages.send` with a token limited to `gmail.send`, held in memory only. The Google Identity script loads on first use or on `prepare()`.
- `GmailSendError.kind`: expired sign-in, popup blocked, rejected, network (sign-in script only) or unknown outcome (the mail may have been sent). Script load, sign-in and each Gmail request have a time limit.
