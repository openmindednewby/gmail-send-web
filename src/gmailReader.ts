import { gmailQueries } from './gmailQuery';
import { concernsOneMail, present, receivedMessage, unreadable } from './gmailReceived';
import { GmailRequests } from './gmailRequest';
import type { GmailSendError } from './GmailSendError';
import { createTokenSource } from './GoogleTokenSource';
import type { GoogleSignInOptions, GoogleTokenSource } from './GoogleTokenSource';
import type { GmailSearch, ReceivedMessage } from './readerTypes';

const GMAIL_READ_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const PAGE_SIZE = '100';
const NOT_FOUND = 404;
const FAILURES_IN_A_ROW_BEFORE_STOPPING = 3;

export interface GmailReaderOptions extends GoogleSignInOptions {
  mailbox?: string;
  requestTimeoutMs?: number;
}

export interface GmailReader {
  prepare: () => Promise<void>;
  signedInMailbox: () => Promise<string>;
  read: (search: GmailSearch) => AsyncGenerator<ReceivedMessage, void, undefined>;
  /** Returns the reader's gmail.readonly token, reusing the cached one and signing in only when needed. */
  getToken: () => Promise<string>;
}

interface MessagePage {
  messages: readonly { id: string }[];
  nextPageToken: string;
}

async function* listedIds(requests: GmailRequests, query: string): AsyncGenerator<string, void, undefined> {
  let pageToken: string | undefined;
  do {
    const parameters = new URLSearchParams({ q: query, maxResults: PAGE_SIZE });
    if (pageToken !== undefined) {
      parameters.set('pageToken', pageToken);
    }
    const page = await requests.get<MessagePage>(`/messages?${parameters.toString()}`);
    yield* (page.messages ?? []).map(({ id }) => id);
    pageToken = page.nextPageToken;
  } while (pageToken !== undefined);
}

async function* distinctIds(
  requests: GmailRequests,
  queries: readonly string[],
): AsyncGenerator<string, void, undefined> {
  const seen = new Set<string>();
  for (const query of queries) {
    for await (const id of listedIds(requests, query)) {
      if (!seen.has(id)) {
        seen.add(id);
        yield id;
      }
    }
  }
}

async function messageOrFailure(requests: GmailRequests, id: string): Promise<ReceivedMessage | GmailSendError> {
  try {
    return await receivedMessage(requests, id);
  } catch (error) {
    if (concernsOneMail(error)) {
      return error;
    }
    throw error;
  }
}

async function* readMessages(
  requests: GmailRequests,
  queries: readonly string[],
): AsyncGenerator<ReceivedMessage, void, undefined> {
  let failure: GmailSendError | null = null;
  let failuresInARow = 0;
  for await (const id of distinctIds(requests, queries)) {
    const outcome = await messageOrFailure(requests, id);
    if (!(outcome instanceof Error)) {
      failuresInARow = 0;
      yield outcome;
    } else if (outcome.status !== NOT_FOUND) {
      failure ??= outcome;
      failuresInARow += 1;
    }
    if (failuresInARow === FAILURES_IN_A_ROW_BEFORE_STOPPING) {
      break;
    }
  }
  if (failure !== null) {
    throw failure;
  }
}

function readRequests(
  tokens: GoogleTokenSource,
  getToken: () => Promise<string>,
  requestTimeoutMs?: number,
): GmailRequests {
  return new GmailRequests(
    { getToken, forgetToken: (): void => tokens.forget(), requestTimeoutMs },
    { noAnswer: unreadable, refused: 'Gmail refused to be read' },
  );
}

/** Creates a reader that signs in with only the gmail.readonly scope and keeps its token in memory. */
export function createGmailReader(options: GmailReaderOptions): GmailReader {
  const tokens = createTokenSource(options, { scope: GMAIL_READ_SCOPE, loginHint: options.mailbox });
  return {
    prepare: (): Promise<void> => tokens.prepare(),
    signedInMailbox: async (): Promise<string> => {
      const requests = readRequests(tokens, () => tokens.getToken(), options.requestTimeoutMs);
      const profile = await requests.get<{ emailAddress: string }>('/profile');
      return present(profile.emailAddress);
    },
    read: async function* (search): AsyncGenerator<ReceivedMessage, void, undefined> {
      const queries = gmailQueries(search);
      const token = await tokens.startSession();
      yield* readMessages(readRequests(tokens, () => tokens.sameSession(token), options.requestTimeoutMs), queries);
    },
    getToken: (): Promise<string> => tokens.getToken(),
  };
}
