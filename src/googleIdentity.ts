import { GmailErrorKind } from './GmailErrorKind';
import { GmailSendError } from './GmailSendError';

const GOOGLE_IDENTITY_URL = 'https://accounts.google.com/gsi/client';

export interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
}

export interface GoogleTokenError {
  type: string;
}

export interface GoogleTokenClient {
  requestAccessToken: (options: { prompt: string }) => void;
}

export interface GoogleOauth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    include_granted_scopes: boolean;
    login_hint?: string;
    callback: (response: GoogleTokenResponse) => void;
    error_callback: (error: GoogleTokenError) => void;
  }) => GoogleTokenClient;
}

interface GoogleGlobal {
  google?: { accounts?: { oauth2?: GoogleOauth2 } };
}

function readOauth2(): GoogleOauth2 | undefined {
  return (globalThis as GoogleGlobal).google?.accounts?.oauth2;
}

function injectScript(timeoutMs: number): Promise<GoogleOauth2> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const fail = (): void => {
      clearTimeout(timer);
      script.remove();
      reject(new GmailSendError(GmailErrorKind.Network, 'Could not load Google sign-in'));
    };
    const timer = setTimeout(fail, timeoutMs);
    script.src = GOOGLE_IDENTITY_URL;
    script.async = true;
    script.onerror = fail;
    script.onload = (): void => {
      const oauth2 = readOauth2();
      if (oauth2 === undefined) {
        fail();
        return;
      }
      clearTimeout(timer);
      resolve(oauth2);
    };
    document.head.appendChild(script);
  });
}

export function loadGoogleIdentity(timeoutMs: number): Promise<GoogleOauth2> {
  const loaded = readOauth2();
  return loaded === undefined ? injectScript(timeoutMs) : Promise.resolve(loaded);
}
