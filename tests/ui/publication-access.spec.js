const { test, expect } = require("@playwright/test");

const endpoint = "https://script.google.com/macros/s/AKfycbzZgmU-msHncbv54IT0B034oEoUJYVUTbhrT2I8guNRq1VUf_pVKedw-AzzCRc25r03/exec";

for (const language of ["en", "ja"]) {
  const ja = language === "ja";
  test("offers public links and an email-only request in " + language, async ({ page }) => {
    if (ja) await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(ja ? "/ja/publications/" : "/publications/");

    await expect(page.getByRole("heading", { name: ja ? "論文の入手方法" : "How to access our publications" })).toBeVisible();
    const description = page.locator(".publication-access-copy");
    await expect(description).toContainText(ja ? "申請なしで読めます" : "without applying");
    await expect(description).toContainText(ja ? "パスワード付きPDF" : "password-protected PDFs");
    await expect(description.getByRole("link", { name: "researchmap" })).toHaveAttribute(
      "href",
      "https://researchmap.jp/kenji_fukushima/published_papers?lang=" + language + "&limit=100"
    );
    const publicText = page.locator('a[href^="https://pmc.ncbi.nlm.nih.gov/articles/"]').first();
    await expect(publicText).toBeVisible();
    await expect(publicText).toHaveText(ja ? "無料全文" : "Free full text");
    const preprint = page.getByRole("link", { name: ja ? /^プレプリント$/ : /^preprint$/i }).first();
    await expect(preprint).toBeVisible();
    await expect(preprint).toHaveAttribute("href", /^https?:\/\//);

    const open = page.getByRole("button", { name: ja ? "アクセスを申請" : "Request access", exact: true });
    await open.click();
    const dialog = page.getByRole("dialog", { name: ja ? "論文PDFの閲覧申請" : "Request publication access" });
    const email = dialog.getByRole("textbox", { name: ja ? "メールアドレス" : "Email address" });
    await expect(email).toBeFocused();
    await expect(email).toHaveAttribute("type", "email");
    await expect(email).toHaveAccessibleDescription(ja ? /申請履歴には保存しません/ : /do not store your address in a request log/);
    await expect(dialog.locator('input[name="name"], input[name="affiliation"]')).toHaveCount(0);
    await expect(dialog).toContainText(ja ? "24時間以内" : "within 24 hours");
    await expect(dialog).toContainText(ja ? "1回限り" : "only once");
    const consent = dialog.getByRole("checkbox");
    await expect(consent).toHaveAccessibleName(ja ? /再配布せず/ : /not to redistribute/);
    const form = dialog.locator("form");
    await expect(form).toHaveAttribute("action", endpoint);
    await expect(form).toHaveAttribute("method", "post");
    await expect(dialog.locator('input[name="form_started_at"]')).not.toHaveValue("");
    await expect(dialog.getByRole("button", { name: ja ? "確認メールを送信" : "Send verification email" })).toBeVisible();
    await email.fill("reader@example.invalid");
    expect(await form.evaluate((element) => element.checkValidity())).toBe(false);
    await consent.check();
    // Inspect the form locally without sending data to Apps Script.
    expect(await form.evaluate((element) => Object.fromEntries(new FormData(element)))).toEqual({
      form_started_at: expect.stringMatching(/^\d+$/),
      website: "",
      email: "reader@example.invalid",
      consent: "yes",
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await dialog.getByRole("button", { name: ja ? "キャンセル" : "Cancel" }).click();
    await expect(dialog).not.toBeVisible();
    await open.click();
    await expect(email).toHaveValue("");
    await expect(consent).not.toBeChecked();
  });
}
