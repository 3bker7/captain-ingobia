// Firebase is intentionally NOT statically imported: a static module graph
// made the browser download Firebase before app.js could paint the shell.
// Load it only on an explicit Google click, a pending redirect return, or
// sign-out. The public window API below is unchanged.
const FIREBASE_APP_URL = 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
const FIREBASE_AUTH_URL = 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
let firebaseModulesPromise = null;
function mark(name) {
  try { performance.mark(`ingobia:${name}`); } catch { /* timing only */ }
}
function loadFirebase() {
  if (!firebaseModulesPromise) {
    mark('firebase-load-start');
    firebaseModulesPromise = Promise.all([import(FIREBASE_APP_URL), import(FIREBASE_AUTH_URL)])
      .then(([appModule, authModule]) => { mark('firebase-load-end'); return { ...appModule, ...authModule }; })
      .catch((error) => { firebaseModulesPromise = null; throw error; });
  }
  return firebaseModulesPromise;
}
// Warm Firebase only when auth is visible/near interaction, never on guest
// home first paint. Preloading also initializes Auth so redirect return
// does not pay module + initialization latency serially after the click.
window.ingobiaGooglePreload = () => { loadFirebase().then(() => firebaseAuth()).catch(() => {}); };

let auth = null;
const POPUP_TIMEOUT_MS = 120000;
const REDIRECT_RESULT_TIMEOUT_MS = 12000;
const REDIRECT_FAST_FALLBACK_MS = 1800;
let signInInFlight = null;
let redirectResultInFlight = null;

async function firebaseAuth() {
  const { initializeApp, getAuth } = await loadFirebase();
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
    // Explicit persistence (C-14), chosen deliberately: local persistence
    // is what lets a full-page redirect return in Brave/in-app browsers
    // recover the result; session/in-memory persistence loses it when the
    // return lands in a new tab/context. The leftover-session risk is
    // closed in app.js instead: a stored-nonce pending attempt is required
    // before any exchange, and clearSessionLocal/cancel/failure sign
    // Firebase out. Set once, before any sign-in attempt.
    const { setPersistence, browserLocalPersistence } = await loadFirebase();
    await setPersistence(auth, browserLocalPersistence);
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
  // A just-completed popup/redirect token is fresh; force-refresh added a
  // needless network round trip. The Worker still verifies exp/signature.
  return result.user.getIdToken(false);
}

async function provider() {
  const { GoogleAuthProvider } = await loadFirebase();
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
    const [{ signInWithPopup, signInWithRedirect }, auth, googleProvider] = await Promise.all([
      loadFirebase(), firebaseAuth(), provider(),
    ]);
    if (preferRedirect()) {
      await signInWithRedirect(auth, googleProvider);
      return null;
    }
    return idTokenFrom(await withTimeout(signInWithPopup(auth, googleProvider), POPUP_TIMEOUT_MS, 'google_timeout'));
  })().finally(() => { signInInFlight = null; });
  return signInInFlight;
};

// Consume a redirect result at most once per page load. Some browsers
// return null from getRedirectResult even though Firebase restored the
// signed-in user, so fall back to authStateReady()/currentUser. The app
// only calls this when a fresh, unexpired, stored-nonce pending attempt
// from an explicit click in this browser exists (never from a URL marker
// alone), so a stale Firebase session is never silently exchanged.
window.ingobiaGoogleRedirectToken = () => {
  if (redirectResultInFlight) return redirectResultInFlight;
  redirectResultInFlight = (async () => {
    mark('google-redirect-consume-start');
    const [{ getRedirectResult }, currentAuth] = await Promise.all([loadFirebase(), firebaseAuth()]);
    const redirectPromise = getRedirectResult(currentAuth);
    const readyPromise = typeof currentAuth.authStateReady === 'function'
      ? currentAuth.authStateReady().then(() => currentAuth.currentUser)
      : Promise.resolve(currentAuth.currentUser);
    // Fast recovery: some browsers restore currentUser quickly while
    // getRedirectResult hangs on its iframe/storage handshake. The app only
    // calls this for a fresh stored-nonce pending attempt, so using that
    // restored user cannot silently exchange a stale unrelated session.
    const fastUser = await Promise.race([
      redirectPromise.then((result) => result?.user || null),
      readyPromise.then(async (user) => {
        if (!user) return null;
        await new Promise((resolve) => setTimeout(resolve, REDIRECT_FAST_FALLBACK_MS));
        return user;
      }),
      new Promise((resolve) => setTimeout(() => resolve(currentAuth.currentUser || null), REDIRECT_RESULT_TIMEOUT_MS)),
    ]).catch(() => currentAuth.currentUser || null);
    if (fastUser) {
      mark('google-redirect-token-ready');
      return fastUser.getIdToken(false);
    }
    const result = await withTimeout(redirectPromise, REDIRECT_RESULT_TIMEOUT_MS, 'google_timeout');
    const token = await idTokenFrom(result);
    if (token) { mark('google-redirect-token-ready'); return token; }
    await readyPromise.catch(() => {});
    const token2 = currentAuth.currentUser ? await currentAuth.currentUser.getIdToken(false) : null;
    if (token2) mark('google-redirect-token-ready');
    return token2;
  })();
  return redirectResultInFlight;
};

window.ingobiaGoogleSignOut = async () => {
  try {
    const [{ signOut }, auth] = await Promise.all([loadFirebase(), firebaseAuth()]);
    await signOut(auth);
  } catch { /* local session is cleared by the app */ }
};

// Token for an already-restored Firebase user (e.g. after a redirect
// return) without starting a new sign-in. Used by the ban-appeal proof
// so a suspended user is not redirected away a second time.
window.ingobiaGoogleCurrentToken = async () => {
  const currentAuth = await firebaseAuth();
  if (typeof currentAuth.authStateReady === 'function') await currentAuth.authStateReady().catch(() => {});
  return currentAuth.currentUser ? currentAuth.currentUser.getIdToken(false) : null;
};
