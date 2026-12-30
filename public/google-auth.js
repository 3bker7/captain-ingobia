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
  if (!auth) auth = getAuth(initializeApp(config));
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
    if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(error?.code)) {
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
    window.dispatchEvent(new CustomEvent('ingobia-google-error', { detail: { code: error?.code || '' } }));
    return null;
  }
};

window.ingobiaGoogleSignOut = async () => {
  try { await signOut(firebaseAuth()); } catch { /* local session is cleared by the app */ }
};
