import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';

let auth = null;
const POPUP_TIMEOUT_MS = 120000;
const REDIRECT_RESULT_TIMEOUT_MS = 30000;
let signInInFlight = null;
let redirectResultInFlight = null;

function firebaseAuth() {
  // Read config lazily: module/defer script ordering or a stale service
  // worker must not freeze an undefined config for the page lifetime.
  const config = window.CAPTAIN_INGOBIA_FIREBASE_CONFIG;
  if (!config?.apiKey || !config?.projectId) {
    const error = new Error('تسجيل Google غير متاح حاليًا');
    error.code = 'google/not-configured';
    throw error;
  }
  if (!auth) {
    // On the production Pages domain, use the same-domain /__/auth proxy.
    // This avoids cross-origin storage blocking in Brave/Safari/Chrome.
    const authDomain = location.hostname === 'ingobia.pages.dev' ? location.hostname : config.authDomain;
    auth = getAuth(initializeApp({ ...config, authDomain }));
  }
  auth.languageCode = 'ar';
  return auth;
}

function withTimeout(promise, ms, code) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        const error = new Error('Google sign-in timed out');
        error.code = code;
        reject(error);
      }, ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function idTokenFrom(result) {
  if (!result?.user) return null;
  return result.user.getIdToken(true);
}

function provider() {
  const value = new GoogleAuthProvider();
  value.setCustomParameters({ prompt: 'select_account' });
  return value;
}

function preferRedirect() {
  // Mobile popup windows can open as a detached tab and never hand control
  // back to the app (observed in Brave). One full-page redirect is the
  // single, predictable attempt on touch devices; desktop keeps popup.
  return window.innerWidth <= 768
    || Boolean(window.matchMedia?.('(max-width: 768px)').matches)
    || Boolean(window.matchMedia?.('(pointer: coarse)').matches)
    || Number(navigator.maxTouchPoints || 0) > 0
    || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
}

// Exactly one Firebase attempt per user click. In particular, an
// internal auth error must NOT automatically start a second redirect
// attempt: that popup -> redirect -> return -> click cycle was the loop.
// The caller owns the attempt state and only a fresh explicit click retries.
window.ingobiaGoogleSignIn = () => {
  if (signInInFlight) return signInInFlight;
  signInInFlight = (async () => {
    if (preferRedirect()) {
      await signInWithRedirect(firebaseAuth(), provider());
      return null;
    }
    return idTokenFrom(await withTimeout(signInWithPopup(firebaseAuth(), provider()), POPUP_TIMEOUT_MS, 'google_timeout'));
  })().finally(() => { signInInFlight = null; });
  return signInInFlight;
};

// Consume a redirect result at most once per page load. Some browsers
// return null from getRedirectResult even though Firebase restored the
// signed-in user, so fall back to authStateReady()/currentUser. The app
// only calls this when a fresh, unexpired pending attempt exists, so a
// stale Firebase session is never silently exchanged.
window.ingobiaGoogleRedirectToken = () => {
  if (redirectResultInFlight) return redirectResultInFlight;
  redirectResultInFlight = (async () => {
    const currentAuth = firebaseAuth();
    const result = await withTimeout(getRedirectResult(currentAuth), REDIRECT_RESULT_TIMEOUT_MS, 'google_timeout');
    const token = await idTokenFrom(result);
    if (token) return token;
    if (typeof currentAuth.authStateReady === 'function') await currentAuth.authStateReady();
    return currentAuth.currentUser ? currentAuth.currentUser.getIdToken(true) : null;
  })();
  return redirectResultInFlight;
};

window.ingobiaGoogleSignOut = async () => {
  try {
    const { signOut } = await import('https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js');
    await signOut(firebaseAuth());
  } catch { /* local session is cleared by the app */ }
};
