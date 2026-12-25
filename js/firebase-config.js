// Restaurant-specific settings. While apiKey starts with "REPLACE_" the site runs
// in demo mode: everything is kept in this browser's localStorage.
//
// 1. Paste the web app config from Firebase console > Project settings.
// 2. Set OWNER_EMAIL (lowercase) and use the same address in firestore.rules and storage.rules.
// 3. Enable Google + Anonymous sign-in, publish both rules files, and add your
//    GitHub Pages domain under Authentication > Settings > Authorized domains.

export const firebaseConfig = {
  apiKey: "AIzaSyAuv4Yb8NdW4qZ7gG2BEmZGsgZUoJPQcgs",
  authDomain: "restaurant-management-sy-e4b2c.firebaseapp.com",
  projectId: "restaurant-management-sy-e4b2c",
  storageBucket: "restaurant-management-sy-e4b2c.firebasestorage.app",
  messagingSenderId: "732986242988",
  appId: "1:732986242988:web:702862fe1ea09befe72c09"
};

export const OWNER_EMAIL = 'pocketpixelshots@gmail.com';
