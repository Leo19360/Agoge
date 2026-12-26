/* ============================================
   AGOGE - La clé de discussion sur cet appareil
   Trois façons de la retrouver après un mot de passe oublié : un appareil qui l'a encore,
   le code de secours, ou l'ancien mot de passe. Le serveur ne reçoit jamais la clé, ni le code.
   ============================================ */

// Rangement de l'appareil, séparé du cache d'Agoge : vider l'un ne touche pas à l'autre
const ChatKeyStore = (() => {
  function open() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('agoge-cles', 1);
      request.onupgradeneeded = () => ['keys', 'peers'].forEach((name) => request.result.createObjectStore(name));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  async function use(store, mode, action) {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(store, mode);
        const request = action(tx.objectStore(store));
        tx.oncomplete = () => resolve(request.result);
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }
  return {
    get: (store, id) => use(store, 'readonly', (s) => s.get(id)),
    set: (store, id, value) => use(store, 'readwrite', (s) => s.put(value, id)),
    remove: (store, id) => use(store, 'readwrite', (s) => s.delete(id))
  };
})();

// api : les appels /api/coach/keys ; account : identifiant du compte connecté
const createChatKeys = ({ api, account, store }) => {
  let pending = Promise.resolve(); // connexion en cours : la page attend qu'elle ait trouvé la clé
  let memory = null; // { account, id, publicKey, privateKey } : la clé prête à servir

  // ---------- COPIE DE L'APPAREIL ----------
  // La clé privée y est chiffrée par une clé que le navigateur refuse de montrer. Elle reste après une
  // déconnexion forcée, pour pouvoir être protégée par le nouveau mot de passe.
  async function keep(id, publicKey, pkcs8) {
    const owner = account();
    const privateKey = await ChatCrypto.usable(pkcs8);
    memory = { account: owner, id, publicKey, privateKey };
    try {
      const deviceKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, deviceKey, pkcs8);
      await store.set('keys', owner, { publicKey, privateKey, deviceKey, iv, data });
      if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    } catch (e) {
      console.warn('Clé gardée seulement jusqu’à la fermeture de la page :', e.name); // navigation privée
    }
  }

  // La copie de ce compte, si elle va avec la clé publique donnée
  async function deviceCopy(publicKey) {
    const copy = await store.get('keys', account()).catch(() => null);
    return copy && copy.publicKey === publicKey ? copy : null;
  }

  async function exportCopy(publicKey) {
    const copy = await deviceCopy(publicKey);
    if (!copy) return null;
    const pkcs8 = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: copy.iv }, copy.deviceKey, copy.data).catch(() => null);
    return pkcs8 && (await ChatCrypto.publicOf(pkcs8)) === publicKey ? pkcs8 : null;
  }

  // ---------- ÉTAT ----------
  // none : discussion jamais activée ; ready : prête ; locked : mot de passe à taper ;
  // stale : mot de passe réinitialisé, clé à retrouver.
  // refresh : prête ici, mais la copie du serveur s'ouvre encore avec l'ancien mot de passe.
  async function status() {
    await pending.catch(() => {});
    const { key } = await api.get();
    if (!key) return { state: 'none' };
    if (!memory || memory.account !== account() || memory.publicKey !== key.public_key) {
      const copy = await deviceCopy(key.public_key);
      memory = copy ? { account: account(), id: key.id, publicKey: key.public_key, privateKey: copy.privateKey } : null;
    }
    if (memory) return { state: 'ready', refresh: key.stale };
    return { state: key.stale ? 'stale' : 'locked' };
  }

  const ready = () => (memory && memory.account === account() ? memory : null);

  async function rewrap(key, pkcs8, password) {
    await api.setPassword({ key_id: key.id, password, ...(await ChatCrypto.wrap(pkcs8, password)) });
  }

  // À chaque connexion, avec le mot de passe tapé. Ne demande rien, et ne remplace jamais une clé.
  const login = (password) => { pending = openWith(password); return pending; };
  async function openWith(password) {
    const { key } = await api.get();
    if (!key) return 'none';
    let pkcs8 = await exportCopy(key.public_key);
    if (pkcs8 && !key.stale) {
      await keep(key.id, key.public_key, pkcs8);
      return 'ready';
    }
    const opened = await ChatCrypto.unwrap(key, password, key.public_key);
    pkcs8 = opened || pkcs8;
    if (!pkcs8) return key.stale ? 'stale' : 'locked';
    if (key.stale || !opened) await rewrap(key, pkcs8, password);
    await keep(key.id, key.public_key, pkcs8);
    return 'ready';
  }

  // ---------- ACTIVATION ----------
  // En deux temps : le code de secours est montré avant que la clé soit envoyée
  async function prepare(password) {
    await api.check(password);
    const [{ publicKey, pkcs8 }, code] = [await ChatCrypto.newPair(), ChatCrypto.newRecoveryCode()];
    const [byPassword, byCode] = await Promise.all([ChatCrypto.wrap(pkcs8, password), ChatCrypto.wrap(pkcs8, ChatCrypto.cleanRecoveryCode(code))]);
    return {
      code,
      async commit(replace = false) {
        const { id } = await api.create({
          password, replace, public_key: publicKey, ...byPassword, recovery_salt: byCode.salt, recovery_wrapped: byCode.wrapped
        });
        await keep(id, publicKey, pkcs8);
      }
    };
  }

  // Nouveau code : l'ancien marche jusqu'à commit()
  async function prepareCode(password) {
    await api.check(password);
    const { key } = await api.get();
    const pkcs8 = await exportCopy(key.public_key) || await ChatCrypto.unwrap(key, password, key.public_key);
    if (!pkcs8) throw new Error("Retrouve d'abord ta clé dans l'onglet Coaching");
    const code = ChatCrypto.newRecoveryCode();
    const { salt, wrapped } = await ChatCrypto.wrap(pkcs8, ChatCrypto.cleanRecoveryCode(code));
    return { code, commit: () => api.setRecovery({ key_id: key.id, password, recovery_salt: salt, recovery_wrapped: wrapped }) };
  }

  // ---------- RÉCUPÉRATION ----------
  async function recover(password, open, refusal) {
    await api.check(password);
    const { key } = await api.get();
    const pkcs8 = await open(key);
    if (!pkcs8) throw new Error(refusal);
    await rewrap(key, pkcs8, password);
    await keep(key.id, key.public_key, pkcs8);
  }
  const recoverWithCode = (code, password) => recover(
    password,
    (key) => ChatCrypto.unwrap({ salt: key.recovery_salt, wrapped: key.recovery_wrapped }, ChatCrypto.cleanRecoveryCode(code), key.public_key),
    'Ce code de secours ne correspond pas'
  );
  const recoverWithOldPassword = (old, password) => recover(
    password, (key) => ChatCrypto.unwrap(key, old, key.public_key), "Ce n'est pas le mot de passe que tu avais quand la clé a été enregistrée"
  );

  // La clé, chiffrée par le nouveau mot de passe, à joindre au changement de mot de passe. null si la discussion n'est pas activée.
  async function forNewPassword(current, next) {
    const { key } = await api.get();
    if (!key) return null;
    const pkcs8 = await ChatCrypto.unwrap(key, current, key.public_key) || await exportCopy(key.public_key);
    return pkcs8 ? { key_id: key.id, ...(await ChatCrypto.wrap(pkcs8, next)) } : null;
  }

  // Déconnexion voulue : la clé quitte l'appareil. Une déconnexion forcée appelle lock().
  async function forget() {
    const owner = account();
    memory = null;
    await store.remove('keys', owner);
  }
  const lock = () => { memory = null; };

  // Sans réseau, la copie de l'appareil suffit à savoir que la discussion est activée
  async function isActive() {
    if (await store.get('keys', account()).catch(() => null)) return true;
    return api.get().then(({ key }) => Boolean(key), () => false);
  }

  // ---------- CLÉS DE L'AUTRE PERSONNE ----------
  // Les clés déjà vues, par lien. Une clé inconnue peut venir d'un mot de passe oublié,
  // ou d'un serveur trafiqué : la page prévient et attend un accord.
  const peerId = (linkId) => `${account()}:${linkId}`;
  async function unknownPeerKeys(linkId, publicKeys) {
    const known = await store.get('peers', peerId(linkId)).catch(() => null);
    if (known) return publicKeys.filter((key) => !known.includes(key));
    await trustPeerKeys(linkId, publicKeys);
    return [];
  }
  const trustPeerKeys = (linkId, publicKeys) => store.set('peers', peerId(linkId), publicKeys).catch(() => {});

  return {
    status, ready, login, prepare, prepareCode, recoverWithCode, recoverWithOldPassword, forNewPassword,
    forget, lock, isActive, unknownPeerKeys, trustPeerKeys
  };
};

window.createChatKeys = createChatKeys;
if (window.API) window.ChatKeys = createChatKeys({ api: API.coach.keys, account: API.accountId, store: ChatKeyStore });
