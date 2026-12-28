import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  reauthenticateWithPopup,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(
  app,
  (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId ||
    'ai-studio-995a4ed6-f5fe-4102-955e-289e3f4deb0b'
);
export const auth = getAuth(app);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Gmail Workspace provider with send scope
const gmailProvider = new GoogleAuthProvider();
gmailProvider.addScope('https://www.googleapis.com/auth/gmail.send');
gmailProvider.setCustomParameters({
  prompt: 'consent select_account',
  access_type: 'offline',
});

// In-memory token cache (never stored in localStorage/sessionStorage per security guidelines)
let cachedGmailAccessToken: string | null = null;
let cachedGmailUserEmail: string | null = null;

// Clear cached token if user logs out
auth.onAuthStateChanged((user) => {
  if (!user) {
    cachedGmailAccessToken = null;
    cachedGmailUserEmail = null;
  }
});

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (credential?.accessToken) {
    cachedGmailAccessToken = credential.accessToken;
    cachedGmailUserEmail = result.user.email || '';
  }
  return result.user;
}

export async function connectGmailAccount(): Promise<{ user: User; accessToken: string; email: string }> {
  const provider = new GoogleAuthProvider();
  provider.addScope('https://www.googleapis.com/auth/gmail.send');
  provider.setCustomParameters({
    prompt: 'consent select_account',
    access_type: 'offline',
  });

  let result;
  try {
    if (auth.currentUser) {
      try {
        result = await reauthenticateWithPopup(auth.currentUser, provider);
      } catch (reauthErr: any) {
        if (
          reauthErr?.code === 'auth/popup-closed-by-user' ||
          reauthErr?.code === 'auth/cancelled-popup-request' ||
          reauthErr?.code === 'auth/popup-blocked'
        ) {
          throw reauthErr;
        }
        console.warn('reauthenticateWithPopup fell back to signInWithPopup:', reauthErr);
        result = await signInWithPopup(auth, provider);
      }
    } else {
      result = await signInWithPopup(auth, provider);
    }
  } catch (err: any) {
    console.error('Google popup error:', err);
    if (err?.code === 'auth/popup-blocked') {
      throw new Error(
        'Popup was blocked by your browser. Please allow popups for this site in your browser address bar and try again.'
      );
    }
    if (err?.code === 'auth/popup-closed-by-user') {
      throw new Error(
        'The Google authorization window was closed. If Google shows "Google hasn\'t verified this app", click "Advanced" > "Go to [app] (unsafe)" and grant permissions.'
      );
    }
    if (err?.code === 'auth/cancelled-popup-request') {
      throw new Error('Another sign-in window was already open. Please try again.');
    }
    if (err?.code === 'auth/unauthorized-domain') {
      throw new Error(
        'This domain is not authorized in Firebase Auth. Please verify your authorized domains settings.'
      );
    }
    throw new Error(err?.message || 'Failed to authenticate with Google.');
  }

  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error(
      'Could not retrieve access token from Google sign-in. Please ensure popups and third-party cookies are allowed.'
    );
  }
  cachedGmailAccessToken = credential.accessToken;
  cachedGmailUserEmail = result.user.email || auth.currentUser?.email || '';
  return {
    user: result.user,
    accessToken: cachedGmailAccessToken,
    email: cachedGmailUserEmail,
  };
}

export function getCachedGmailAccessToken(): string | null {
  return cachedGmailAccessToken;
}

export function getCachedGmailUserEmail(): string | null {
  return cachedGmailUserEmail || auth.currentUser?.email || null;
}

export function clearGmailCachedToken(): void {
  cachedGmailAccessToken = null;
  cachedGmailUserEmail = null;
}

/**
 * Send an email directly via the official Gmail REST API using the in-memory OAuth Bearer token.
 * Formats payload according to RFC 2822 specifications with URL-safe Base64 encoding.
 */
export async function sendGmailEmailDirectly(
  to: string,
  subject: string,
  bodyText: string
): Promise<{ success: boolean; messageId?: string }> {
  const token = cachedGmailAccessToken;
  if (!token) {
    throw new Error('Gmail is not authorized. Please connect your Gmail account in the Connected Accounts tab.');
  }

  const cleanTo = to.trim();
  if (!cleanTo) {
    throw new Error('Recipient email address cannot be empty.');
  }

  // Build RFC 2822 compliant message with UTF-8 subject header
  const utf8Subject = `=?utf-8?B?${btoa(unescape(encodeURIComponent(subject)))}?=`;
  const messageLines = [
    `To: ${cleanTo}`,
    'Content-Type: text/plain; charset=utf-8',
    'MIME-Version: 1.0',
    `Subject: ${utf8Subject}`,
    '',
    bodyText,
  ];
  const rawMessage = messageLines.join('\r\n');
  const base64UrlMessage = btoa(unescape(encodeURIComponent(rawMessage)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw: base64UrlMessage }),
  });

  if (!response.ok) {
    const errorBody = await response.json().catch(() => null);
    const detailedMessage =
      errorBody?.error?.message || `Gmail API error HTTP ${response.status} (${response.statusText})`;
    throw new Error(detailedMessage);
  }

  const data = await response.json();
  return { success: true, messageId: data.id };
}

export async function signOutUser(): Promise<void> {
  clearGmailCachedToken();
  await signOut(auth);
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration: client is offline.');
      return false;
    }
    return true;
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
