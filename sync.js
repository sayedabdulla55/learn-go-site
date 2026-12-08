// Sync keeps the work in this browser and the work in your account the same.
// It works on any storage, so the tests can run it without a browser.
import { checkPassword, checkUsername, loginSecret, newSalt, open, seal, SignedOut, workKey, ROUNDS } from "./account.js";
import { cleanProgress, emptyProgress, mergeProgress } from "./progress.js";

const WAIT = 3000; // after a change, wait this long for more before saving

export class Sync {
  // storage has read(name, fallback), store(name, value) and names(prefix).
  // progress is the Progress of this browser. onChange is told when work
  // from another device arrived.
  constructor({ cloud, keys, storage, progress, onChange = () => {}, rounds = ROUNDS, now = () => Date.now() }) {
    Object.assign(this, { cloud, keys, storage, progress, onChange, rounds, now });
    this.session = storage.read("account", null);
    this.key = null;
    this.error = "";
    this.queue = Promise.resolve();
    this.timer = null;
    this.applying = false;
  }

  // start finds the key of a session from an earlier visit, and fetches news.
  async start() {
    if (!this.session) return;
    this.key = await this.keys.get(this.session.uid);
    if (this.key) await this.sync().catch(() => {});
  }

  status() {
    const s = this.session;
    return {
      available: Boolean(this.cloud), signedIn: Boolean(s), username: s?.username ?? "", locked: Boolean(s) && !this.key,
      saved: s?.synced ?? 0, waiting: Boolean(s?.dirty), error: this.error,
    };
  }

  #save() {
    this.storage.store("account", this.session);
  }

  // changed is called after the progress or any code changes in this browser.
  changed() {
    if (!this.session || this.applying) return;
    if (!this.session.dirty) {
      this.session.dirty = true;
      this.#save();
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.sync().catch(() => {}), WAIT);
  }

  work() {
    const code = {};
    for (const name of this.storage.names("code:")) code[name.slice(5)] = this.storage.read(name, "");
    return { progress: this.progress.p, code };
  }

  // apply joins work from the cloud into this browser. Where both changed the
  // same exercise, the cloud wins when it is the newer one.
  apply(remote, cloudWins) {
    this.applying = true;
    try {
      const mine = this.progress.p;
      const theirs = cleanProgress(remote.progress ?? emptyProgress());
      const p = cloudWins ? mergeProgress(mine, theirs) : mergeProgress(theirs, mine);
      this.progress.p = p;
      this.storage.store("progress", p);
      let codes = 0;
      for (const [id, code] of Object.entries(remote.code ?? {})) {
        if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(id) || typeof code !== "string") continue;
        const here = this.storage.read("code:" + id, null);
        if (here === code || (here !== null && !cloudWins)) continue;
        this.storage.store("code:" + id, code);
        codes++;
      }
      return codes;
    } finally {
      this.applying = false;
    }
  }

  // sync runs one exchange with the cloud at a time.
  sync() {
    const run = this.queue.then(() => this.#exchange());
    this.queue = run.catch(() => {});
    return run;
  }

  async #exchange() {
    const s = this.session;
    if (!s || !this.key || !this.cloud) return;
    try {
      const doc = await this.cloud.load(s);
      if (doc && doc.updated > s.synced) {
        // Newer work from another device.
        if (doc.salt !== s.salt) throw new SignedOut("Your password was changed on another device. Sign in again with the new one.");
        const arrived = this.apply(await open(this.key, doc), true);
        s.synced = doc.updated;
        this.#save();
        this.onChange(arrived);
      }
      if (s.dirty || !doc) {
        s.dirty = false;
        const sealed = await seal(this.key, this.work());
        const updated = Math.max(this.now(), (doc?.updated ?? 0) + 1);
        try {
          await this.cloud.save(s, { salt: s.salt, ...sealed, updated });
        } catch (err) {
          s.dirty = true;
          throw err;
        }
        s.synced = updated;
      }
      this.error = "";
      this.#save();
    } catch (err) {
      this.error = err.message;
      if (err instanceof SignedOut) await this.lock();
      else this.#save();
      throw err;
    }
  }

  // lock forgets the key but keeps the session and the work, until the password is entered again.
  async lock() {
    if (this.session) await this.keys.delete(this.session.uid);
    this.key = null;
  }

  async #begin(username, password, s, salt) {
    this.key = await workKey(password, salt, this.rounds);
    await this.keys.set(s.uid, this.key);
    this.session = { username, uid: s.uid, refresh: s.refresh, id: s.id, expires: s.expires, salt, synced: 0, dirty: false };
    this.error = "";
    this.#save();
  }

  async signUp(username, password) {
    const u = checkUsername(username);
    const p = checkPassword(password, u);
    const s = await this.cloud.signUp(u, await loginSecret(u, p, this.rounds));
    await this.#begin(u, p, s, newSalt());
    this.session.dirty = true;
    await this.sync();
  }

  // signIn joins the work of the account with the work in this browser.
  async signIn(username, password) {
    const u = checkUsername(username);
    if (!password) throw new Error("Enter your password.");
    const s = await this.cloud.signIn(u, await loginSecret(u, password, this.rounds));
    const doc = await this.cloud.load(s);
    const had = Object.keys(this.progress.p.lessons).length + this.storage.names("code:").length > 0;
    await this.#begin(u, password, s, doc?.salt || newSalt());
    if (doc) {
      const arrived = this.apply(await open(this.key, doc), true);
      this.session.synced = doc.updated;
      this.onChange(arrived);
    }
    this.session.dirty = had || !doc;
    this.#save();
    await this.sync();
  }

  // unlock signs in again as the same person, after a new visit or a new password.
  unlock(password) {
    if (!this.session) throw new Error("You are not signed in.");
    return this.signIn(this.session.username, password);
  }

  // signOut saves first. Then this browser forgets the work, which stays in the account.
  async signOut({ force = false } = {}) {
    if (!this.session) return;
    if (this.key && this.session.dirty) {
      try {
        await this.sync();
      } catch (err) {
        if (!force) throw new Error(err.message + " You are still signed in, so nothing is lost.");
      }
    }
    clearTimeout(this.timer);
    await this.lock();
    this.session = null;
    this.storage.store("account", null);
    for (const name of this.storage.names("code:")) this.storage.store(name, null);
    this.progress.p = emptyProgress();
    this.storage.store("progress", this.progress.p);
    this.error = "";
  }

  async changePassword(current, next) {
    const s = this.session;
    if (!s || !this.key) throw new Error("Sign in first.");
    const p = checkPassword(next, s.username);
    if (p === current) throw new Error("The new password is the same as the old one.");
    await this.sync();
    // Signing in again proves the old password, and Firebase asks for a fresh sign-in anyway.
    const fresh = await this.cloud.signIn(s.username, await loginSecret(s.username, current, this.rounds));
    const changed = await this.cloud.changeSecret(fresh, await loginSecret(s.username, p, this.rounds));
    const synced = s.synced;
    await this.#begin(s.username, p, changed, newSalt());
    this.session.synced = synced;
    this.session.dirty = true;
    this.#save();
    await this.sync();
  }

  // deleteAccount removes the account and its work from the cloud. This browser keeps its copy.
  async deleteAccount(password) {
    const s = this.session;
    if (!s) throw new Error("You are not signed in.");
    const fresh = await this.cloud.signIn(s.username, await loginSecret(s.username, password, this.rounds));
    await this.cloud.remove(fresh);
    await this.cloud.deleteUser(fresh);
    clearTimeout(this.timer);
    await this.lock();
    this.session = null;
    this.storage.store("account", null);
    this.error = "";
  }
}
