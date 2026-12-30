import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';

const config = window.CAPTAIN_INGOBIA_FIREBASE_CONFIG;
let auth = null;

function firebaseAuth() {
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

async function idTokenFrom(result) {
  if (!result?.user) return null;
  return result.user.getIdToken(true);
}

window.ingobiaGoogleSignIn = async () => {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    return await idTokenFrom(await signInWithPopup(firebaseAuth(), provider));
  } catch (error) {
    if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/internal-error'].includes(error?.code)) {
      await signInWithRedirect(firebaseAuth(), provider);
      return null;
    }
    throw error;
  }
};

window.ingobiaGoogleRedirectToken = async () => {
  try {
    return await idTokenFrom(await getRedirectResult(firebaseAuth()));
  } catch (error) {
    throw error;
  }
};

window.ingobiaGoogleSignOut = async () => {
  try { await signOut(firebaseAuth()); } catch { /* local session is cleared by the app */ }
};
