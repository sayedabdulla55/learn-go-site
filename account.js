// Accounts for the public website: a username and a password keep your work in
// the cloud, so it is the same on every computer.
//
// Firebase (from Google, free) checks the password and stores one document per
// person. Two things protect that document:
//
// - Your password never leaves the browser. Firebase gets a value derived from
//   it with PBKDF2, so it never learns the password itself.
// - Your work is locked with AES-256-GCM in the browser, with a key derived from
//   the password in a second, separate way. Firebase only ever sees the locked
//   data, and nobody can read it without your password.
//
// The flip side: a forgotten password cannot be reset, because nobody else has
// the key. Keep a downloaded copy of your work as well.

// PBKDF2 rounds, as OWASP advises for SHA-256 (2023 and later).
export const ROUNDS = 600_000;

// Firebase signs people in with an email address. A username becomes one that
// can never receive mail: .invalid is reserved for that by RFC 2606.
export const DOMAIN = "users.learn-go.invalid";

const USERNAME = /^[a-z0-9][a-z0-9._-]{2,29}$/;

export function checkUsername(name) {
  const u = String(name ?? "").trim().toLowerCase();
  if (!USERNAME.test(u)) throw new Error("A username has 3 to 30 characters: small letters, digits, and . _ or - after the first one.");
  return u;
}

export function checkPassword(password, username = "") {
  const p = String(password ?? "");
  if (p.length < 10) throw new Error("Use a password of at least 10 characters. A few words with spaces between them are easy to remember.");
  if (p.length > 200) throw new Error("That password is too long. Use at most 200 characters.");
  if (username && p.toLowerCase().includes(username)) throw new Error("The password must not contain the username.");
  return p;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

export function toBase64(bytes) {
  let s = "";
  const b = new Uint8Array(bytes);
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(text) {
  const s = atob(text);
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
}

const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const passwordKey = (password) => crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits", "deriveKey"]);

// loginSecret is what Firebase gets instead of the password.
export async function loginSecret(username, password, rounds = ROUNDS) {
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode("learn-go/login/" + username), iterations: rounds },
    await passwordKey(password), 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// workKey locks and unlocks your work. It cannot be taken out of the browser.
export async function workKey(password, salt, rounds = ROUNDS) {
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: fromBase64(salt), iterations: rounds },
    await passwordKey(password), { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export const newSalt = () => toBase64(random(16));

const squeeze = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

// seal turns a value into locked text, and open turns it back.
export async function seal(key, value) {
  const iv = random(12);
  const packed = await squeeze(enc.encode(JSON.stringify(value)), new CompressionStream("gzip"));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, packed);
  return { iv: toBase64(iv), data: toBase64(new Uint8Array(data)) };
}

export async function open(key, { iv, data }) {
  let plain;
  try {
    plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(iv) }, key, fromBase64(data));
  } catch {
    throw new Error("Your saved work could not be unlocked with this password.");
  }
  return JSON.parse(dec.decode(await squeeze(new Uint8Array(plain), new DecompressionStream("gzip"))));
}

/* Firebase, through its REST API: no library to download. */

const AUTH = "https://identitytoolkit.googleapis.com/v1/";
const TOKEN = "https://securetoken.googleapis.com/v1/token";
const STORE = "https://firestore.googleapis.com/v1/";

const MESSAGES = {
  EMAIL_EXISTS: "That username is taken. Choose another one, or sign in.",
  EMAIL_NOT_FOUND: "The username or password is wrong.",
  INVALID_PASSWORD: "The username or password is wrong.",
  INVALID_LOGIN_CREDENTIALS: "The username or password is wrong.",
  USER_DISABLED: "This account was turned off.",
  USER_NOT_FOUND: "This account no longer exists. Sign in again.",
  TOKEN_EXPIRED: "You were signed out. Sign in again.",
  INVALID_REFRESH_TOKEN: "You were signed out. Sign in again.",
  CREDENTIAL_TOO_OLD_LOGIN_AGAIN: "For your safety, enter your password again first.",
  TOO_MANY_ATTEMPTS_TRY_LATER: "Too many tries. Wait a few minutes, then try again.",
  OPERATION_NOT_ALLOWED: "Accounts are not turned on for this website yet.",
  PERMISSION_DENIED: "The cloud refused this. Sign out and in again.",
  UNAUTHENTICATED: "You were signed out. Sign in again.",
  RESOURCE_EXHAUSTED: "The free daily limit of the cloud is used up. Your work is safe in this browser and is saved tomorrow.",
};

// SignedOut means the session cannot go on without the password.
export class SignedOut extends Error {}

const SIGNED_OUT = new Set(["TOKEN_EXPIRED", "INVALID_REFRESH_TOKEN", "USER_NOT_FOUND", "USER_DISABLED", "UNAUTHENTICATED"]);

export class Cloud {
  // config is { apiKey, projectId }. fetch can be replaced in tests.
  constructor(config, { fetch = globalThis.fetch.bind(globalThis), now = () => Date.now() } = {}) {
    this.config = config;
    this.fetch = fetch;
    this.now = now;
  }

  async #call(url, init) {
    let res;
    try {
      res = await this.fetch(url, init);
    } catch {
      throw new Error("Could not reach the cloud. Check your internet connection.");
    }
    if (res.status === 404 && init.method !== "POST") return null;
    const body = await res.json().catch(() => ({}));
    if (res.ok) return body;
    // Auth names the problem in message ("EMAIL_EXISTS : …"), Firestore in status.
    const code = [String(body.error?.message ?? "").split(/[ :]/)[0], body.error?.status].find((c) => c in MESSAGES) ?? "";
    const text = MESSAGES[code] ?? (res.status >= 500 ? "The cloud is not answering. Try again later." : "The cloud refused this request.");
    throw SIGNED_OUT.has(code) ? new SignedOut(text) : new Error(text);
  }

  #auth(path, body) {
    return this.#call(`${AUTH}${path}?key=${encodeURIComponent(this.config.apiKey)}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
  }

  #session(r) {
    return { uid: r.localId ?? r.user_id, refresh: r.refreshToken ?? r.refresh_token, id: r.idToken ?? r.id_token, expires: this.now() + Number(r.expiresIn ?? r.expires_in ?? 3600) * 1000 };
  }

  async signUp(username, secret) {
    return this.#session(await this.#auth("accounts:signUp", { email: `${username}@${DOMAIN}`, password: secret, returnSecureToken: true }));
  }

  async signIn(username, secret) {
    return this.#session(await this.#auth("accounts:signInWithPassword", { email: `${username}@${DOMAIN}`, password: secret, returnSecureToken: true }));
  }

  async changeSecret(s, secret) {
    return this.#session(await this.#auth("accounts:update", { idToken: await this.token(s), password: secret, returnSecureToken: true }));
  }

  async deleteUser(s) {
    await this.#auth("accounts:delete", { idToken: await this.token(s) });
  }

  // token gives a valid ID token for the session, and renews it when it is old.
  async token(s) {
    if (s.id && s.expires - this.now() > 60_000) return s.id;
    const r = await this.#call(`${TOKEN}?key=${encodeURIComponent(this.config.apiKey)}`, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: s.refresh }).toString(),
    });
    Object.assign(s, this.#session(r));
    return s.id;
  }

  #doc(s) {
    return `${STORE}projects/${encodeURIComponent(this.config.projectId)}/databases/(default)/documents/users/${encodeURIComponent(s.uid)}`;
  }

  async #store(s, method, body) {
    return this.#call(this.#doc(s), {
      method, headers: { Authorization: "Bearer " + await this.token(s), ...(body && { "Content-Type": "application/json" }) },
      body: body && JSON.stringify(body),
    });
  }

  // load gives the saved document, or null when there is none yet.
  async load(s) {
    const d = await this.#store(s, "GET");
    if (!d?.fields) return null;
    const f = d.fields;
    return { salt: f.salt?.stringValue ?? "", iv: f.iv?.stringValue ?? "", data: f.data?.stringValue ?? "", updated: Number(f.updated?.integerValue ?? 0) };
  }

  async save(s, { salt, iv, data, updated }) {
    await this.#store(s, "PATCH", { fields: {
      v: { integerValue: "1" }, salt: { stringValue: salt }, iv: { stringValue: iv }, data: { stringValue: data }, updated: { integerValue: String(updated) },
    } });
  }

  async remove(s) {
    await this.#store(s, "DELETE");
  }
}

/* Keeping the key between visits: IndexedDB can hold a key that cannot be read out. */

export const keyStore = {
  db: null,
  memory: new Map(),
  async open() {
    if (this.db) return this.db;
    this.db = await new Promise((resolve, reject) => {
      const r = indexedDB.open("learn-go", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("keys");
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    return this.db;
  },
  async run(mode, fn) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const t = db.transaction("keys", mode);
      const r = fn(t.objectStore("keys"));
      t.oncomplete = () => resolve(r.result);
      t.onerror = () => reject(t.error);
    });
  },
  async get(id) {
    try {
      return (await this.run("readonly", (s) => s.get(id))) ?? this.memory.get(id) ?? null;
    } catch {
      return this.memory.get(id) ?? null;
    }
  },
  async set(id, key) {
    this.memory.set(id, key);
    try { await this.run("readwrite", (s) => s.put(key, id)); } catch {}
  },
  async delete(id) {
    this.memory.delete(id);
    try { await this.run("readwrite", (s) => s.delete(id)); } catch {}
  },
};
