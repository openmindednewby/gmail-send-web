import { GmailErrorKind } from './GmailErrorKind';
import { GmailSendError } from './GmailSendError';
import { loadGoogleIdentity } from './googleIdentity';
import type { GoogleOauth2, GoogleTokenClient, GoogleTokenError, GoogleTokenResponse } from './googleIdentity';

const EXPIRY_MARGIN_MS = 60_000;
const MS_PER_SECOND = 1000;
const DEFAULT_SCRIPT_TIMEOUT_MS = 15_000;
const DEFAULT_SIGN_IN_TIMEOUT_MS = 180_000;

interface CachedToken {
  value: string;
  expiresAt: number;
}

interface PendingSignIn {
  resolve: (token: string) => void;
  reject: (error: GmailSendError) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface TokenSourceLimits {
  scriptTimeoutMs: number;
  signInTimeoutMs: number;
}

export interface GoogleSignInOptions {
  clientId: string;
  scriptTimeoutMs?: number;
  signInTimeoutMs?: number;
}

export interface GoogleAccessRequest {
  scope: string;
  loginHint?: string;
}

function isLive(token: CachedToken): boolean {
  return Date.now() < token.expiresAt;
}

function sessionEnded(): GmailSendError {
  return new GmailSendError(GmailErrorKind.SignInExpired, 'The Google sign-in has expired');
}

function errorKindOf(type: string): GmailErrorKind {
  if (type === 'popup_failed_to_open') {
    return GmailErrorKind.PopupBlocked;
  }
  return type === 'popup_closed' ? GmailErrorKind.SignInExpired : GmailErrorKind.Rejected;
}

export class GoogleTokenSource {
  private token: CachedToken | null = null;
  private client: GoogleTokenClient | null = null;
  private library: Promise<GoogleOauth2> | null = null;
  private inFlight: Promise<string> | null = null;
  private pending: PendingSignIn | null = null;

  constructor(
    private readonly clientId: string,
    private readonly request: GoogleAccessRequest,
    private readonly limits: TokenSourceLimits,
  ) {}

  async prepare(): Promise<void> {
    await this.loadLibrary();
  }

  getToken(): Promise<string> {
    if (this.token !== null && isLive(this.token)) {
      return Promise.resolve(this.token.value);
    }
    this.inFlight ??= this.requestToken().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  startSession(): Promise<string> {
    return this.token === null || isLive(this.token) ? this.getToken() : Promise.reject(sessionEnded());
  }

  sameSession(token: string): Promise<string> {
    const stillOpen = this.token !== null && this.token.value === token && isLive(this.token);
    return stillOpen ? Promise.resolve(token) : Promise.reject(sessionEnded());
  }

  forget(): void {
    this.token = null;
  }

  private loadLibrary(): Promise<GoogleOauth2> {
    this.library ??= loadGoogleIdentity(this.limits.scriptTimeoutMs).catch((error: unknown) => {
      this.library = null;
      throw error;
    });
    return this.library;
  }

  private async requestToken(): Promise<string> {
    const client = await this.tokenClient();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.fail(new GmailSendError(GmailErrorKind.SignInExpired, 'Google sign-in did not finish in time'));
      }, this.limits.signInTimeoutMs);
      this.pending = { resolve, reject, timer };
      client.requestAccessToken({ prompt: '' });
    });
  }

  private async tokenClient(): Promise<GoogleTokenClient> {
    const oauth2 = await this.loadLibrary();
    this.client ??= oauth2.initTokenClient({
      client_id: this.clientId,
      scope: this.request.scope,
      include_granted_scopes: false,
      login_hint: this.request.loginHint,
      callback: (response) => this.handleResponse(response),
      error_callback: (error) => this.handleError(error),
    });
    return this.client;
  }

  private handleResponse(response: GoogleTokenResponse): void {
    const value = response.access_token;
    if (value === undefined) {
      this.fail(new GmailSendError(GmailErrorKind.Rejected, `Google refused sign-in: ${response.error ?? 'no token'}`));
      return;
    }
    this.token = { value, expiresAt: Date.now() + Number(response.expires_in) * MS_PER_SECOND - EXPIRY_MARGIN_MS };
    this.takePending()?.resolve(value);
  }

  private handleError(error: GoogleTokenError): void {
    this.fail(new GmailSendError(errorKindOf(error.type), `Google sign-in failed: ${error.type}`));
  }

  private fail(error: GmailSendError): void {
    this.takePending()?.reject(error);
  }

  private takePending(): PendingSignIn | null {
    const pending = this.pending;
    if (pending !== null) {
      clearTimeout(pending.timer);
    }
    this.pending = null;
    return pending;
  }
}

export function createTokenSource(options: GoogleSignInOptions, request: GoogleAccessRequest): GoogleTokenSource {
  return new GoogleTokenSource(options.clientId, request, {
    scriptTimeoutMs: options.scriptTimeoutMs ?? DEFAULT_SCRIPT_TIMEOUT_MS,
    signInTimeoutMs: options.signInTimeoutMs ?? DEFAULT_SIGN_IN_TIMEOUT_MS,
  });
}
