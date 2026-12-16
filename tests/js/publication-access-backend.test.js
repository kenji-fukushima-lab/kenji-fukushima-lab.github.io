const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const backendSource = fs.readFileSync(path.resolve(__dirname, "../../automation/apps-script/publication-access-request/Code.gs"), "utf8");
const serviceUrl = "https://script.example.invalid/exec";
const email = "reader@example.invalid";
const hash = (text) => crypto.createHash("sha256").update(text).digest("hex");
const signedBytes = (buffer) => Array.from(new Int8Array(buffer));

function backendHarness() {
  let now = Date.parse("2026-07-23T14:55:00Z"); // 23:55 in Japan
  let locked = false;
  const errors = [];
  const mail = { quota: 100, sent: [], fail: false };
  const state = { DOWNLOAD_PASSWORD: "private<&>", REQUEST_SPREADSHEET_ID: "legacy" };
  const writes = [];
  const properties = {
    getProperty: (name) => state[name] ?? null,
    setProperties(values) {
      assert.ok(locked);
      writes.push(JSON.stringify(values));
      for (const [name, value] of Object.entries(values)) {
        assert.ok(Buffer.byteLength(value) < 9 * 1024);
        state[name] = value;
      }
    },
    setProperty: (name, value) => properties.setProperties({ [name]: value }),
    deleteProperty(name) {
      assert.ok(locked);
      delete state[name];
    },
  };
  const sandbox = {
    console: { error: (...args) => errors.push(args.map(String).join(" ")) },
    Date: class extends Date {
      constructor() {
        super(now);
      }
      static now() {
        return now;
      }
    },
    PropertiesService: { getScriptProperties: () => properties },
    LockService: {
      getScriptLock: () => ({
        waitLock() {
          assert.ok(!locked);
          locked = true;
        },
        releaseLock() {
          assert.ok(locked);
          locked = false;
        },
      }),
    },
    Utilities: {
      Charset: { UTF_8: "utf8" },
      DigestAlgorithm: { SHA_256: "sha256" },
      computeDigest: (algo, text, charset) => signedBytes(crypto.createHash(algo).update(text, charset).digest()),
      computeHmacSha256Signature: (text, key, charset) => signedBytes(crypto.createHmac("sha256", key).update(text, charset).digest()),
      getUuid: crypto.randomUUID,
      formatDate: (date, timeZone) => date.toLocaleDateString("sv-SE", { timeZone }),
    },
    ScriptApp: {
      getService: () => ({ getUrl: () => serviceUrl }),
    },
    MailApp: {
      getRemainingDailyQuota: () => mail.quota,
      sendEmail(message) {
        assert.ok(locked);
        if (mail.fail) throw new Error("Error sending to " + message.to);
        mail.sent.push(message);
        mail.quota -= 1;
      },
    },
    HtmlService: { createHtmlOutput: (html) => ({ setTitle: () => ({ addMetaTag: () => html }) }) },
  };
  vm.runInNewContext(backendSource, sandbox);
  sandbox.setup();
  return {
    state,
    mail,
    errors,
    writes,
    setup: sandbox.setup,
    advance: (minutes) => (now += minutes * 60000),
    cleanup: sandbox.cleanupPublicationAccess,
    locked: () => locked,
    tokens: () => JSON.parse(state.ACCESS_TOKENS || "{}"),
    codes: () => JSON.parse(state.ACCESS_DAILY || "{}").codes || [],
    submit: (fields = {}) => sandbox.doPost({ parameter: { email, consent: "yes", form_started_at: String(now - 2000), ...fields } }),
    token: (index = 0) => mail.sent[index].body.match(/\?token=([0-9a-f]{64})/)[1],
    open: (token) => sandbox.doGet({ parameter: { token } }),
    redeem: (token) => sandbox.doPost({ parameter: { redeem_token: token } }),
  };
}

test("setup preserves existing private settings without trigger management permissions", () => {
  const app = backendHarness();
  const key = app.state.ACCESS_HMAC_KEY;
  assert.ok(key);
  app.setup();
  assert.equal(typeof app.cleanup, "function");
  assert.equal(app.state.ACCESS_HMAC_KEY, key);
  assert.equal(app.state.REQUEST_SPREADSHEET_ID, "legacy");
  assert.equal(app.state.DOWNLOAD_PASSWORD, "private<&>");
  delete app.state.ACCESS_HMAC_KEY;
  assert.match(app.submit(), /could not be processed/);
  assert.equal(app.mail.sent.length, 0);
});

test("only the mail recipient sees the address, even for submissions from a cached old form", () => {
  const app = backendHarness();
  const response = app.submit({ email: " READER@EXAMPLE.INVALID ", name: "Legacy name", affiliation: "Legacy affiliation" });
  assert.match(response, /Please check your email/);
  const message = app.mail.sent[0];
  assert.equal(message.to, email);
  assert.ok(message.body.includes(serviceUrl + "?token=" + app.token()));
  assert.match(message.body, /24時間/);
  const code = crypto
    .createHmac("sha256", app.state.ACCESS_HMAC_KEY)
    .update("2026-07-23\n" + email)
    .digest("hex");
  assert.deepEqual(app.codes(), [code]);
  assert.deepEqual(Object.keys(app.tokens()), [hash(app.token())]);
  const stored = JSON.stringify([app.writes, app.errors, response]);
  for (const sensitive of [email, hash(email), app.token(), "Legacy name", "Legacy affiliation", "private<&>"]) {
    assert.ok(!stored.includes(sensitive));
  }
  assert.doesNotMatch(message.body, /Legacy|private|reader@/);
  assert.equal(app.locked(), false);
});

test("GET previews are safe, POST reveals the escaped password once and sends no second email", () => {
  const app = backendHarness();
  app.mail.quota = 1;
  app.submit();
  const token = app.token();
  const form = app.open(token);
  assert.equal(app.open(token), form);
  assert.match(form, /<form method="post" target="_top"/);
  assert.ok(form.includes('action="' + serviceUrl + '"'));
  assert.ok(form.includes('name="redeem_token" value="' + token + '"'));
  assert.doesNotMatch(form, /private|researchmap/);
  const page = app.redeem(token);
  assert.match(page, /private&lt;&amp;&gt;/);
  assert.match(page, /https:\/\/researchmap.jp\//);
  assert.ok(!page.includes(token));
  assert.deepEqual(app.tokens(), {});
  assert.match(app.redeem(token), /link unavailable/);
  assert.match(app.open(token), /link unavailable/);
  app.mail.quota = 50;
  app.submit();
  assert.equal(app.mail.sent.length, 1);
  assert.equal(app.locked(), false);
});

test("unknown, malformed and expired links cannot reveal a password even when cleanup is delayed", () => {
  const app = backendHarness();
  app.submit();
  for (const token of ['"><script>', "a".repeat(64), ""]) {
    assert.doesNotMatch(app.open(token), /private|<script>|redeem_token/);
    assert.match(app.redeem(token), /link unavailable/);
  }
  app.advance(24 * 60 - 1);
  assert.match(app.open(app.token()), /Show password/);
  app.advance(1);
  assert.match(app.redeem(app.token()), /link unavailable/);
  assert.match(app.open(app.token()), /link unavailable/);
  app.cleanup();
  assert.deepEqual(app.tokens(), {});
  assert.ok(!app.state.ACCESS_DAILY);
  assert.equal(app.locked(), false);
});

test("the daily limit resets at midnight JST independently of token lifetime", () => {
  const app = backendHarness();
  app.submit();
  const code = app.codes()[0];
  app.submit({ email: " READER@EXAMPLE.INVALID " });
  assert.equal(app.mail.sent.length, 1);
  app.advance(5);
  app.cleanup();
  assert.ok(!app.state.ACCESS_DAILY);
  app.submit();
  assert.notEqual(app.codes()[0], code);
  assert.equal(app.mail.sent.length, 2);
  app.advance(24 * 60 - 5);
  app.cleanup();
  assert.deepEqual(Object.keys(app.tokens()), [hash(app.token(1))]);
  assert.match(app.redeem(app.token(1)), /private&lt;/);
  assert.equal(app.state.REQUEST_SPREADSHEET_ID, "legacy");
});

test("two full JST days of active tokens fit in storage and later submissions drop expired tokens", () => {
  const app = backendHarness();
  for (let day = 0; day < 2; day++) {
    for (let i = 0; i < 46; i++) app.submit({ email: "visitor" + i + "@example.invalid" });
    assert.equal(app.mail.sent.length, (day + 1) * 45);
    assert.equal(app.codes().length, 45);
    app.advance(5);
  }
  assert.equal(Object.keys(app.tokens()).length, 90);
  app.advance(24 * 60 - 5);
  app.submit();
  assert.equal(Object.keys(app.tokens()).length, 1);
  assert.equal(app.locked(), false);
});

test("send failures release the reservation and redact recipient details from errors", () => {
  const app = backendHarness();
  app.submit({ email: "other@example.invalid" });
  const tokens = app.tokens();
  const codes = app.codes();
  app.mail.fail = true;
  const response = app.submit();
  assert.match(response, /could not be processed/);
  assert.ok(!JSON.stringify([response, app.errors, app.writes]).includes(email));
  assert.deepEqual(app.tokens(), tokens);
  assert.deepEqual(app.codes(), codes);
  assert.equal(app.locked(), false);
  app.mail.fail = false;
  app.submit();
  assert.equal(app.mail.sent.length, 2);
});

test("a temporarily unavailable password does not consume a valid token", () => {
  const app = backendHarness();
  app.submit();
  delete app.state.DOWNLOAD_PASSWORD;
  assert.match(app.redeem(app.token()), /could not be processed/);
  app.state.DOWNLOAD_PASSWORD = "restored";
  assert.match(app.redeem(app.token()), /restored/);
});

test("consent, single recipient, timing, honeypot and quota are checked before issuing a token", () => {
  const app = backendHarness();
  for (const fields of [{ consent: "" }, { email: "invalid" }, { email: "a,b@example.invalid" }, { email: "x".repeat(250) + "@a.test" }]) {
    assert.match(app.submit(fields), /could not be processed/);
  }
  for (const fields of [
    { website: "spam" },
    { form_started_at: "" },
    { form_started_at: Date.parse("2026-07-23T14:55:00Z") },
    { form_started_at: 1 },
  ]) {
    assert.match(app.submit(fields), /Please check your email/);
  }
  app.mail.quota = 0;
  app.submit();
  assert.equal(app.mail.sent.length, 0);
  assert.ok(!app.state.ACCESS_DAILY && !app.state.ACCESS_TOKENS);
  assert.equal(app.locked(), false);
});

test("status exposes only the source revision without storage or mail access", () => {
  const sandbox = {
    ContentService: {
      MimeType: { JSON: "json" },
      createTextOutput: (body) => ({ setMimeType: () => JSON.parse(body) }),
    },
  };
  vm.runInNewContext(backendSource, sandbox);
  const status = sandbox.doGet({ parameter: { status: "1" } });
  assert.equal(status.service, "kflab-publication-access");
  assert.match(status.source_revision, /^[a-f0-9]{64}$/);
  assert.deepEqual(Object.keys(status).sort(), ["service", "source_revision"]);
});
