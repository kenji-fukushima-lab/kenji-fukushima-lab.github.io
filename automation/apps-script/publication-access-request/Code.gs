const SOURCE_REVISION = "19168eaf087d5cd12dc779b1af7e62ef096ec750316be0107819066bd08e4fd3";

const CONFIG = Object.freeze({
  TIME_ZONE: "Asia/Tokyo",
  RESEARCHMAP_URL: "https://researchmap.jp/kenji_fukushima/published_papers?lang=en",
  TOKEN_VALID_HOURS: 24,
  MAX_REQUESTS_PER_DAY: 45,
  MIN_FORM_FILL_MILLISECONDS: 1500,
  MAX_FORM_FILL_MILLISECONDS: 2 * 60 * 60 * 1000,
  SENDER_NAME: "Fukushima Lab",
});

// Run once as the deploying account before updating the existing deployment.
// Only this setup creates a key. A missing key must never silently reset limits.
function setup() {
  withLock_((properties) => {
    getDownloadPassword_(properties);
    if (!properties.getProperty("ACCESS_HMAC_KEY")) {
      properties.setProperty("ACCESS_HMAC_KEY", createToken_());
    }
  });
}

function withLock_(handler) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    return handler(PropertiesService.getScriptProperties());
  } finally {
    lock.releaseLock();
  }
}

function doGet(e) {
  const params = (e && e.parameter) || {};
  if (params.status === "1") {
    return ContentService.createTextOutput(JSON.stringify({ service: "kflab-publication-access", source_revision: SOURCE_REVISION })).setMimeType(
      ContentService.MimeType.JSON
    );
  }
  if (!params.token) {
    return renderPage_("Fukushima Lab publication access", "<p>Open the verification link in your email to request access.</p>");
  }

  // Mail scanners can follow links. Only an explicit POST consumes the token.
  const token = String(params.token);
  if (!isToken_(token) || !(readTokens_(PropertiesService.getScriptProperties())[sha256_(token)] > Date.now())) {
    return renderInvalidLink_();
  }
  return renderPage_(
    "Confirm publication access",
    [
      "<p>You can view the download password once. Please do not share it.</p>",
      '<p lang="ja">パスワードは1回だけ表示されます。他の方と共有しないでください。</p>',
      '<form method="post" target="_top" action="' + escapeHtml_(serviceUrl_()) + '">',
      '<input type="hidden" name="redeem_token" value="' + escapeHtml_(token) + '">',
      '<button type="submit">Show password / <span lang="ja">パスワードを表示</span></button>',
      "</form>",
    ].join("")
  );
}

function doPost(e) {
  try {
    const params = (e && e.parameter) || {};
    if (params.redeem_token !== undefined) {
      const token = String(params.redeem_token);
      if (!isToken_(token)) return renderInvalidLink_();
      return withLock_((properties) => redeemToken_(properties, token));
    }

    if (String(params.website || "").trim() || !isPlausibleFormTiming_(params.form_started_at)) {
      return renderRequestAccepted_();
    }
    const email = String(params.email || "")
      .trim()
      .toLowerCase();
    // MailApp accepts recipient lists. Allow exactly one address.
    if (params.consent !== "yes" || email.length > 254 || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]{2,}$/.test(email)) {
      throw new Error("Invalid request");
    }
    withLock_((properties) => requestVerification_(properties, email));
    return renderRequestAccepted_();
  } catch {
    // Service errors can include recipient addresses. Never log or echo them.
    console.error("Publication access request failed");
    return renderPage_("Request could not be processed", "<p>Please check your information and try again later.</p>");
  }
}

function requestVerification_(properties, email) {
  const key = properties.getProperty("ACCESS_HMAC_KEY");
  if (!key) throw new Error("Run setup before accepting requests");

  const now = new Date();
  const today = formatRequestDate_(now);
  const daily = readDaily_(properties);
  const codes = daily.date === today ? daily.codes : [];
  const code = hex_(Utilities.computeHmacSha256Signature(today + "\n" + email, key, Utilities.Charset.UTF_8));
  if (codes.length >= CONFIG.MAX_REQUESTS_PER_DAY || codes.includes(code) || MailApp.getRemainingDailyQuota() < 1) return;

  const token = createToken_();
  const tokens = readTokens_(properties);
  removeExpired_(tokens, now.getTime());
  const hash = sha256_(token);
  // Keep rate-limit identifiers separate from one-time links. Reserve both
  // before sending so that a storage failure cannot produce an unusable link.
  properties.setProperties({
    ACCESS_DAILY: JSON.stringify({ date: today, codes: [...codes, code] }),
    ACCESS_TOKENS: JSON.stringify({ ...tokens, [hash]: now.getTime() + CONFIG.TOKEN_VALID_HOURS * 60 * 60 * 1000 }),
  });
  try {
    sendVerificationEmail_(email, token);
  } catch {
    properties.setProperties({
      ACCESS_DAILY: JSON.stringify({ date: today, codes }),
      ACCESS_TOKENS: JSON.stringify(tokens),
    });
    throw new Error("Verification mail failed");
  }
}

function redeemToken_(properties, token) {
  const tokens = readTokens_(properties);
  const hash = sha256_(token);
  if (!(tokens[hash] > Date.now())) return renderInvalidLink_();

  const password = getDownloadPassword_(properties);
  const page = renderPage_(
    "Publication access / 論文の閲覧",
    [
      '<p><a target="_blank" rel="noopener noreferrer" href="' + escapeHtml_(CONFIG.RESEARCHMAP_URL) + '">researchmap</a></p>',
      '<p>Download password / <span lang="ja">ダウンロードパスワード</span></p>',
      "<p><strong>" + escapeHtml_(password) + "</strong></p>",
      "<p>Do not share this password or redistribute the files.</p>",
      '<p lang="ja">パスワードの共有やファイルの再配布はお控えください。</p>',
    ].join("")
  );
  delete tokens[hash];
  properties.setProperty("ACCESS_TOKENS", JSON.stringify(tokens));
  return page;
}

function readDaily_(properties) {
  return JSON.parse(properties.getProperty("ACCESS_DAILY") || "{}");
}

// At most two JST days of unexpired hashes fit in 24 hours (90 entries).
function readTokens_(properties) {
  return JSON.parse(properties.getProperty("ACCESS_TOKENS") || "{}");
}

function removeExpired_(tokens, now) {
  for (const hash of Object.keys(tokens)) {
    if (tokens[hash] <= now) delete tokens[hash];
  }
}

// Select this function in the editor's hourly trigger. This keeps trigger
// management privileges out of the web app. Expiry is enforced even if it runs late.
function cleanupPublicationAccess() {
  withLock_((properties) => {
    const now = new Date();
    const daily = readDaily_(properties);
    if (daily.date && daily.date !== formatRequestDate_(now)) {
      properties.deleteProperty("ACCESS_DAILY");
    }
    const tokens = readTokens_(properties);
    const before = Object.keys(tokens).length;
    removeExpired_(tokens, now.getTime());
    if (Object.keys(tokens).length !== before) properties.setProperty("ACCESS_TOKENS", JSON.stringify(tokens));
  });
}

function serviceUrl_() {
  const url = ScriptApp.getService().getUrl();
  if (!url) throw new Error("Deploy as a web app before accepting requests");
  return url;
}

function sendVerificationEmail_(email, token) {
  const verificationUrl = serviceUrl_() + "?token=" + encodeURIComponent(token);
  MailApp.sendEmail({
    to: email,
    subject: "Fukushima Lab publication access / 論文PDFの閲覧申請",
    body: [
      "Open the link within 24 hours and select “Show password” to view the download password once.",
      "24時間以内にリンクを開き、「パスワードを表示」を押してください。表示は1回限りです。",
      "",
      verificationUrl,
      "",
      "If you did not request access, ignore this email. Please do not forward this link.",
      "お心当たりがない場合は、このメールを破棄してください。リンクの転送はお控えください。",
      "",
      "Fukushima Lab, National Institute of Genetics",
    ].join("\n"),
    name: CONFIG.SENDER_NAME,
  });
}

function getDownloadPassword_(properties) {
  const password = properties.getProperty("DOWNLOAD_PASSWORD");
  if (!password) throw new Error("Missing download password");
  return password;
}

function isPlausibleFormTiming_(rawStartedAt) {
  const startedAt = Number(rawStartedAt);
  if (!Number.isFinite(startedAt)) return false;
  const elapsed = Date.now() - startedAt;
  return elapsed >= CONFIG.MIN_FORM_FILL_MILLISECONDS && elapsed <= CONFIG.MAX_FORM_FILL_MILLISECONDS;
}

function renderRequestAccepted_() {
  return renderPage_(
    "Please check your email",
    [
      "<p>If your request was accepted, we sent a verification link valid for 24 hours. Requests are limited to one per address per day (Japan time).</p>",
      '<p lang="ja">申請を受け付けた場合は、24時間有効な確認リンクを送信しました。申請はメールアドレスごとに日本時間で1日1回までです。</p>',
    ].join("")
  );
}

function renderInvalidLink_() {
  return renderPage_(
    "Verification link unavailable",
    '<p>This link is invalid, expired or already used.</p><p lang="ja">リンクが無効、期限切れ、または使用済みです。</p>'
  );
}

function renderPage_(title, bodyHtml) {
  const html = [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    "<title>" + escapeHtml_(title) + "</title>",
    "<style>body{font-family:system-ui,sans-serif;line-height:1.6;margin:0;background:#f5f7f8;color:#17232d}",
    "main{max-width:38rem;margin:8vh auto;padding:2rem;background:#fff;border-radius:.75rem;overflow-wrap:anywhere}",
    "h1{font-size:1.6rem;margin-top:0}a{color:#1769aa}strong{white-space:pre-wrap;font-size:1.25rem}",
    "button{padding:.75rem 1rem;border:0;border-radius:.4rem;background:#1769aa;color:white;cursor:pointer;font:inherit}</style>",
    "</head><body><main><h1>" + escapeHtml_(title) + "</h1>",
    bodyHtml,
    "</main></body></html>",
  ].join("");
  return HtmlService.createHtmlOutput(html).setTitle(title).addMetaTag("viewport", "width=device-width, initial-scale=1");
}

function createToken_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, "");
}

function isToken_(token) {
  return /^[a-f0-9]{64}$/i.test(token);
}

function sha256_(value) {
  return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8));
}

function hex_(bytes) {
  return bytes.map((byte) => (byte & 255).toString(16).padStart(2, "0")).join("");
}

function formatRequestDate_(date) {
  return Utilities.formatDate(date, CONFIG.TIME_ZONE, "yyyy-MM-dd");
}

function escapeHtml_(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
