# KFLAB publication access

[Code.gs](Code.gs) is the Google Apps Script web app for password-protected
researchmap PDFs. It is deployed separately from the Jekyll site. Public full
text and preprints link directly from the bibliography.

## Request flow and retention

- The form asks for one email address and agreement to the sharing conditions.
  Older forms may still submit names or affiliations. The handler ignores them.
  The address is used in memory to check the daily limit and send one bilingual
  verification email. The app stores no plaintext address or applicant list,
  opens no spreadsheet and logs no submitted values or mail exceptions.
  Email delivery still involves Google and the recipient's mail provider.
- The emailed link opens a confirmation page. A GET cannot reveal the password
  or consume a link, including when a mail scanner opens it. The confirmation
  button posts the token. Under a script lock, the server verifies expiry and
  removes the token before returning the researchmap URL and shared password.
  The 24-hour lifetime and single use apply to the link. The existing download
  password remains shared. Never put it in the site, links, or email.
- `ACCESS_DAILY` contains only the Japan calendar date and HMAC-SHA256 codes
  derived from the date and normalized address with the private
  `ACCESS_HMAC_KEY`. Treat the codes as sensitive. One request per address and
  45 total are allowed per Japan day, subject to mail quota. A failed send
  releases the reservation. Duplicate and quota responses look like acceptance.
- `ACCESS_TOKENS` maps SHA-256 digests of random tokens to expiry times.
  It contains no email identifiers. With the current cap and lifetime there
  can be at most 90 active links across two dates. Check the
  [property size limit](https://developers.google.com/apps-script/guides/services/quotas)
  before increasing either setting.
- Midnight JST invalidates the previous day's codes. Tokens expire exactly
  24 hours after issue, independently of midnight. The next successful request
  prunes old state. An [hourly trigger](https://developers.google.com/apps-script/guides/triggers/installable)
  also removes stale data without traffic. Physical deletion can lag expiry.
  Monitor trigger failures in the deploying account and restore a missing
  trigger in the editor. No long-term usage statistics are retained.

## Updating the existing service

**Deploy the backend first.** The old service rejects email-only requests.
The website uses [the existing endpoint](../../../_data/publication_access.yml).
Keep the project, deployment ID, `/exec` URL, execute-as account, public access
settings and private script properties. Do not create a replacement project.

1. Confirm the project and deployment IDs below with the deploying account.
   For the first switch from the spreadsheet service, let outstanding links
   finish under the old handler. If necessary, temporarily pause new POSTs on
   that service while leaving verification GETs available for 24 hours from
   the last accepted request. This avoids importing old records. The new
   service cannot redeem spreadsheet tokens or count old requests.
2. Replace the source with the reviewed [Code.gs](Code.gs) and compare
   [appsscript.json](appsscript.json). Preserve `DOWNLOAD_PASSWORD` and
   `REQUEST_SPREADSHEET_ID`. Run `setup()` once as the deploying account to
   initialize the HMAC key. Setup does not read the old log. Without the key,
   new requests fail closed. In **Triggers**, ensure there is one trigger for
   `cleanupPublicationAccess` on **Head → Time-driven → Hour timer → Every hour**.
   Manage the trigger in the editor so the script needs no permission to manage
   triggers. Run the cleanup function once to check for errors.
3. Choose **Deploy → Manage deployments → Edit → New version → Deploy** for the
   existing deployment. Run the read-only verification below. Record the Git
   SHA, Apps Script version, deployment ID and verification date when successful.
4. Publish the matching English/Japanese site through the checked workflow.
   Cached forms can still submit extra fields. Avoid rolling back to a
   spreadsheet-writing handler while the new form is active.
5. Review the historical spreadsheet separately with its owner. Confirm any
   retention obligations and obtain authorization before deleting records.
   The web app leaves that data and its permissions unchanged. Check associated
   copies and version history when planning disposal. Never copy private values
   into Git, issues, screenshots or CI artifacts.

## Validation

Run these commands at the repository root. Stamp only after reviewing changes
to Code.gs or the manifest. Local Node tests use synthetic addresses, a fake
clock and mocked Google services. They exercise one-time display, cleanup,
quota, redaction and retries without sending email.

```bash
python3 .github/scripts/publication_access_release.py --stamp
npm run test:unit:js
python3 .github/scripts/publication_access_release.py
```

After deploying, compare the reviewed digest with the live service.

```bash
python3 .github/scripts/publication_access_release.py --verify
```

The `?status=1` response contains only the service name and source digest.
It does not verify trigger installation, mail delivery or password display.
Do not submit the public form for testing. Use an isolated project and
authorized test recipients for any explicitly requested delivery test.

## Last verified deployment

**2026-12-16, 19:38 JST.** The existing deployment was updated from version
6 to 7. The execution list showed no POSTs within the previous 24 hours.
The saved source matched the reviewed code, and the public status digest
passed `--verify`. Setup and a manual cleanup both succeeded. The deploying
account registered one hourly cleanup trigger through the editor. No live
form submission, mail delivery test or inspection of request rows was performed.

- Reviewed backend Git SHA: `61901b4d3286ed9e6dc5d05c16fd6ae2ea4549ab`
- Apps Script project: `1MPNDZ_b_ooWvRGRpNxYrtdlTSb-_1GrZERJwyhKz1p-OuzVLc6zyEs4B`
- Apps Script version: `7` (2026-12-16, Asia/Tokyo)
- Deployment ID: `AKfycbzZgmU-msHncbv54IT0B034oEoUJYVUTbhrT2I8guNRq1VUf_pVKedw-AzzCRc25r03`
- Verified source digest: `19168eaf087d5cd12dc779b1af7e62ef096ec750316be0107819066bd08e4fd3`
