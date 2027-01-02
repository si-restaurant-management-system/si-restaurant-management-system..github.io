import { firebaseConfig, OWNER_EMAIL } from './firebase-config.js';
import { FIREBASE_CDN } from './common.js';
import { assertTableUnchanged, dayKey, dayRange, withRound } from './portal-common.js';

const [
  { initializeApp },
  { getAuth, GoogleAuthProvider, signInWithPopup, signInAnonymously, signOut: firebaseSignOut },
  { getFirestore, collection, doc, getDocsFromServer, getDoc, setDoc, onSnapshot, query, where, orderBy, limit,
    runTransaction, serverTimestamp, Timestamp },
  { getStorage, ref, uploadBytes, getDownloadURL }
] = await Promise.all(['app', 'auth', 'firestore', 'storage'].map((name) => import(`${FIREBASE_CDN}/firebase-${name}.js`)));

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const menuRef = doc(db, 'config', 'menu');
const staffAccessRef = doc(db, 'private', 'staffAccess');

const isOwner = (user) => user.emailVerified && user.email?.toLowerCase() === OWNER_EMAIL.toLowerCase();

export async function restoreSession() {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) return null;
  if (!user.isAnonymous) {
    if (isOwner(user)) return { role: 'owner' };
    await firebaseSignOut(auth);
    return null;
  }
  try {
    // Only a session matching today's code may read orders.
    await getDocsFromServer(query(collection(db, 'orders'), limit(1)));
    return { role: 'staff' };
  } catch {
    return null;
  }
}

export async function signInOwner() {
  let result;
  try {
    result = await signInWithPopup(auth, new GoogleAuthProvider());
  } catch (error) {
    if (['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(error.code)) return null;
    throw new Error(`Google sign-in failed (${error.code}).`);
  }
  if (!isOwner(result.user)) {
    await firebaseSignOut(auth);
    throw new Error(`${result.user.email} is not the owner account for this restaurant.`);
  }
  return { role: 'owner' };
}

export async function signInStaff(code) {
  // Reuses the anonymous account after a wrong code; new accounts are rate limited.
  if (!auth.currentUser?.isAnonymous) await signInAnonymously(auth);
  try {
    await setDoc(doc(db, 'staff_sessions', auth.currentUser.uid), { code, createdAt: serverTimestamp() });
  } catch (error) {
    if (error.code === 'permission-denied') throw new Error('That code is wrong or has expired.');
    throw new Error('Could not sign in. Check your connection and try again.');
  }
  return { role: 'staff' };
}

export const signOut = () => firebaseSignOut(auth);

export function watchMenu(onMenu, onError) {
  return onSnapshot(menuRef, (snapshot) => {
    // An empty cache is not proof that the menu is missing.
    if (!snapshot.exists() && snapshot.metadata.fromCache) return;
    onMenu(snapshot.exists() ? snapshot.data() : null);
  }, onError);
}

// Read-modify-write in a transaction so two devices can't overwrite each other's edits.
export function updateMenu(change) {
  return runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(menuRef);
    const next = change(snapshot.exists() ? snapshot.data() : null);
    transaction.set(menuRef, { ...next, updatedAt: new Date().toISOString() });
  });
}

export async function uploadPhoto(itemId, blob) {
  const extension = blob.type === 'image/webp' ? 'webp' : 'jpg';
  const target = ref(getStorage(app), `menu/${itemId}.${extension}`);
  await uploadBytes(target, blob, { contentType: blob.type, cacheControl: 'public, max-age=604800' });
  return getDownloadURL(target);
}

// The rules reject staff writes based on stale data, so losing a race also
// surfaces as permission-denied. Running the transaction again reads fresh data.
async function transact(run) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await runTransaction(db, run);
    } catch (error) {
      if (error.code !== 'permission-denied' || attempt === 3) throw error;
    }
  }
}

// Order ids are "<day>-<bill number>", so two counters can never claim the same number.
async function claimNumber(transaction, firstNumber) {
  const day = dayKey();
  for (let billNumber = firstNumber; ; billNumber++) {
    const target = doc(db, 'orders', `${day}-${billNumber}`);
    if (!(await transaction.get(target)).exists()) return { billNumber, target };
  }
}

const stamped = (bill) => ({ ...bill, createdBy: auth.currentUser.uid, createdAt: serverTimestamp() });

export function createBill(bill, firstNumber) {
  return transact(async (transaction) => {
    const { billNumber, target } = await claimNumber(transaction, firstNumber);
    transaction.set(target, stamped({ ...bill, billNumber }));
    return { ...bill, billNumber, createdAt: new Date() };
  });
}

const tableRef = (name) => doc(db, 'tables', name);
// Customers can read this copy of a table, so it must never carry dishes or prices.
const statusRef = (name) => doc(db, 'tableStatus', name);
const publicStatus = ({ status, rounds, items }) => ({ status, rounds, lines: items.length, updatedAt: serverTimestamp() });

export function watchTables(onTables, onError) {
  return onSnapshot(query(collection(db, 'tables'), where('status', 'in', ['open', 'bill_requested'])),
    (snapshot) => onTables(new Map(snapshot.docs.map((d) => [d.id, d.data()]))), onError);
}

export function addRound(name, lines) {
  return transact(async (transaction) => {
    const next = withRound((await transaction.get(tableRef(name))).data(), lines);
    transaction.set(tableRef(name), { ...next, updatedAt: serverTimestamp() });
    transaction.set(statusRef(name), publicStatus(next));
    return next;
  });
}

export function requestTableBill(name) {
  return transact(async (transaction) => {
    const table = (await transaction.get(tableRef(name))).data();
    assertTableUnchanged(table);
    const next = { ...table, status: 'bill_requested', updatedAt: serverTimestamp() };
    transaction.set(tableRef(name), next);
    transaction.set(statusRef(name), publicStatus(next));
    return next;
  });
}

// Creates the paid bill and frees the table together.
export function settleTable({ name, extra, expected, makeBill, firstNumber }) {
  return transact(async (transaction) => {
    const table = (await transaction.get(tableRef(name))).data();
    assertTableUnchanged(table, expected);
    const items = extra.length ? withRound(table, extra).items : table.items;
    const { billNumber, target } = await claimNumber(transaction, firstNumber);
    const bill = { ...makeBill(items), billNumber, sessionId: table.sessionId };
    transaction.set(target, stamped(bill));
    transaction.set(tableRef(name), {
      status: 'free', sessionId: table.sessionId, rounds: table.rounds, items, billId: target.id, updatedAt: serverTimestamp()
    });
    transaction.set(statusRef(name), publicStatus({ status: 'free', rounds: table.rounds, items }));
    return { ...bill, createdAt: new Date() };
  });
}

// Owner only: change what has already been ordered. An empty order frees the table.
export function editTable(name, change) {
  return runTransaction(db, async (transaction) => {
    const table = (await transaction.get(tableRef(name))).data();
    assertTableUnchanged(table);
    const items = change(table.items);
    if (items.length) {
      transaction.set(tableRef(name), { ...table, items, updatedAt: serverTimestamp() });
      transaction.set(statusRef(name), publicStatus({ ...table, items }));
    } else {
      transaction.delete(tableRef(name));
      transaction.delete(statusRef(name));
    }
  });
}

export function watchBills(date, onBills, onError) {
  const [start, end] = dayRange(date);
  const todays = query(collection(db, 'orders'),
    where('createdAt', '>=', Timestamp.fromDate(start)),
    where('createdAt', '<', Timestamp.fromDate(end)),
    orderBy('createdAt', 'desc'));
  return onSnapshot(todays, (snapshot) => {
    onBills(snapshot.docs.map((d) => {
      const data = d.data({ serverTimestamps: 'estimate' });
      return { ...data, createdAt: data.createdAt.toDate() };
    }));
  }, onError);
}

export async function getStaffAccess() {
  const snapshot = await getDoc(staffAccessRef);
  if (!snapshot.exists()) return null;
  const { code, expiresAt } = snapshot.data();
  return { code, expiresAt: expiresAt.toDate() };
}

export async function saveStaffAccess({ code, expiresAt }) {
  await setDoc(staffAccessRef, { code, expiresAt: Timestamp.fromDate(expiresAt) });
}
