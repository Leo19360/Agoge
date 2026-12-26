/* ============================================
   AGOGE - Chiffrement de la discussion coach / athlète
   Tout se passe dans l'appareil, avec le chiffrement du navigateur (WebCrypto).
   - Chaque compte a une paire de clés ECDH P-256. La clé privée ne quitte l'appareil que chiffrée,
     par une clé tirée du mot de passe, et une seconde fois par une clé tirée du code de secours.
   - Les deux membres d'un lien calculent la même clé (ECDH puis HKDF), propre à ce lien.
   - Chaque message est chiffré en AES-GCM ; modifié, déplacé dans un autre lien ou attribué à
     l'autre personne, il ne s'ouvre plus.
   ============================================ */
const ChatCrypto = (() => {
  const { subtle } = crypto;
  const ITERATIONS = 600000;
  const CURVE = { name: 'ECDH', namedCurve: 'P-256' };
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  function toBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let text = '';
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(text);
  }
  const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const random = (size) => crypto.getRandomValues(new Uint8Array(size));

  // ---------- CLÉ PRIVÉE ----------
  // Sans I, L, O, 0 ni 1, faciles à confondre : 28 signes parmi 31, soit 138 bits
  const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const CODE_LENGTH = 28;

  function newRecoveryCode() {
    let code = '';
    while (code.length < CODE_LENGTH) {
      const [byte] = random(1);
      if (byte < 248) code += ALPHABET[byte % 31]; // 248 = 8 × 31 : chaque signe a la même chance
    }
    return code.match(/.{4}/g).join('-');
  }
  const cleanRecoveryCode = (text) => String(text || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

  async function secretKey(secret, salt) {
    const material = await subtle.importKey('raw', encoder.encode(secret), 'PBKDF2', false, ['deriveKey']);
    return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  // pkcs8 : la clé privée, en octets. Le résultat peut être envoyé au serveur.
  async function wrap(pkcs8, secret) {
    const [salt, iv] = [random(16), random(12)];
    const data = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, await secretKey(secret, salt), pkcs8));
    const wrapped = new Uint8Array(iv.length + data.length);
    wrapped.set(iv);
    wrapped.set(data, iv.length);
    return { salt: toBase64(salt), wrapped: toBase64(wrapped) };
  }

  // La clé privée, ou null si le mot de passe ou le code est faux, ou si elle ne va pas avec la clé publique
  async function unwrap({ salt, wrapped }, secret, publicKey) {
    if (!salt || !wrapped) return null;
    const bytes = fromBase64(wrapped);
    let pkcs8;
    try {
      pkcs8 = await subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, await secretKey(secret, fromBase64(salt)), bytes.subarray(12));
    } catch (e) {
      return null;
    }
    return (await publicOf(pkcs8)) === publicKey ? pkcs8 : null;
  }

  async function publicOf(pkcs8) {
    const { x, y } = await subtle.exportKey('jwk', await subtle.importKey('pkcs8', pkcs8, CURVE, true, ['deriveBits']));
    const part = (value) => fromBase64(value.replace(/-/g, '+').replace(/_/g, '/'));
    const raw = new Uint8Array(65);
    raw[0] = 4;
    raw.set(part(x), 1);
    raw.set(part(y), 33);
    return toBase64(raw);
  }

  async function newPair() {
    const pair = await subtle.generateKey(CURVE, true, ['deriveBits']);
    return { publicKey: toBase64(await subtle.exportKey('raw', pair.publicKey)), pkcs8: await subtle.exportKey('pkcs8', pair.privateKey) };
  }

  // Utilisable pour lire et écrire, mais impossible à ressortir du navigateur
  const usable = (pkcs8) => subtle.importKey('pkcs8', pkcs8, CURVE, false, ['deriveBits']);

  // ---------- MESSAGES ----------
  async function linkKey(privateKey, peerPublicKey, linkId) {
    const peer = await subtle.importKey('raw', fromBase64(peerPublicKey), CURVE, false, []);
    const shared = await subtle.importKey('raw', await subtle.deriveBits({ name: 'ECDH', public: peer }, privateKey, 256), 'HKDF', false, ['deriveKey']);
    return subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: encoder.encode(`agoge-chat-v1|${linkId}`) },
      shared, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
    );
  }

  const params = (iv, linkId, senderId, part) => ({ name: 'AES-GCM', iv, additionalData: encoder.encode(`${linkId}|${senderId}|${part}`) });

  // Le type du message est dans le texte chiffré. La pièce jointe a son propre vecteur, noté lui aussi
  // dans le message : le serveur ne peut pas échanger deux photos.
  async function encrypt(key, linkId, senderId, content, attachment = null) {
    const iv = random(12);
    const sealed = {};
    let message = content;
    if (attachment) {
      const attachmentIv = random(12);
      sealed.attachment = toBase64(await subtle.encrypt(params(attachmentIv, linkId, senderId, 'photo'), key, attachment));
      message = { ...content, attachment: toBase64(attachmentIv) };
    }
    sealed.iv = toBase64(iv);
    sealed.body = toBase64(await subtle.encrypt(params(iv, linkId, senderId, 'message'), key, encoder.encode(JSON.stringify(message))));
    return sealed;
  }

  // Échoue si le message a été modifié
  const decrypt = async (key, linkId, senderId, { iv, body }) => JSON.parse(decoder.decode(
    await subtle.decrypt(params(fromBase64(iv), linkId, senderId, 'message'), key, fromBase64(body))
  ));
  const decryptAttachment = (key, linkId, senderId, iv, data) => subtle.decrypt(params(fromBase64(iv), linkId, senderId, 'photo'), key, fromBase64(data));

  // Le même des deux côtés : à comparer de vive voix pour vérifier que personne ne s'est glissé au milieu
  async function securityNumber(publicKey, peerPublicKey) {
    const hash = new DataView(await subtle.digest('SHA-256', encoder.encode(`agoge-securite-v1|${[publicKey, peerPublicKey].sort().join('|')}`)));
    return Array.from({ length: 6 }, (_, i) => String(hash.getUint32(i * 4) % 100000).padStart(5, '0')).join(' ');
  }

  return {
    toBase64, fromBase64, newRecoveryCode, cleanRecoveryCode, wrap, unwrap, newPair, usable, publicOf,
    linkKey, encrypt, decrypt, decryptAttachment, securityNumber
  };
})();

window.ChatCrypto = ChatCrypto;
