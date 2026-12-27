const { createHash } = require("node:crypto");

const APPROVER = "kfuku52";
const BOT = "github-actions[bot]";
const FORMS = {
  "member-registration": "### 公開希望日 / Publication Date (YYYY-MM-DD, Asia/Tokyo)",
  resource: "### 掲載操作 / Resource action",
  publication: "### 論文の操作 / Publication action",
  genome: "### ゲノムの操作 / Genome action",
};

function form(issue) {
  const headings = (issue.body || "").split(/\r?\n/);
  const matches = Object.keys(FORMS).filter((name) => headings.includes(FORMS[name]));
  return issue.state === "open" && !issue.pull_request && matches.length === 1 ? matches[0] : null;
}

// Bind the rendered PR to the submitted fields, independent of labels, title and bot comments.
function marker(issue) {
  const digest = createHash("sha256")
    .update(JSON.stringify([issue.number, issue.user.login, issue.body.replace(/\r\n/g, "\n")]))
    .digest("hex");
  return `<!-- submission:${digest} -->`;
}

async function currentSubmission({ github, context }) {
  const { issue, action } = context.payload;
  if (context.eventName !== "issues" || !["opened", "edited", "reopened"].includes(action) || !form(issue)) return false;
  const { data: live } = await github.rest.issues.get({ ...context.repo, issue_number: issue.number });
  return form(live) === form(issue) && marker(live) === marker(issue);
}

async function labelSubmission(github, parameters, name) {
  const { owner, repo } = parameters;
  try {
    await github.rest.issues.getLabel({ owner, repo, name });
  } catch (error) {
    if (error.status !== 404) throw error;
    try {
      await github.rest.issues.createLabel({ owner, repo, name, color: "0E8A16" });
    } catch (creationError) {
      if (creationError.status !== 422) throw creationError;
      // Two first submissions may race to create the label.
      await github.rest.issues.getLabel({ owner, repo, name });
    }
  }
  await github.rest.issues.addLabels({ ...parameters, labels: [name] });
}

async function notifySubmitter({ github, context, error, url, title }) {
  const issue = context.payload.issue;
  const kind = form(issue);
  if (!kind || !(await currentSubmission({ github, context }))) return;
  const tag = `<!-- ${kind}-automation -->`;
  const parameters = { ...context.repo, issue_number: issue.number };
  const label = kind === "resource" ? "resource-request" : kind;
  await labelSubmission(github, parameters, label);
  if (title && ["New member registration", "[Resources]", "[Publication]", "[Genome]"].includes(issue.title?.trim())) {
    await github.rest.issues.update({ ...parameters, title });
  }
  const message = error
    ? ["申請内容を確認し、この Issue の本文を修正してください。 / Please correct this issue body.", error]
    : [
        `申請の PR / Submission PR: ${url}`,
        "福島（@kfuku52）が PR を承認し、検査が通ると自動でマージされます。申請の修正はこの Issue の本文を編集してください。",
        "The PR merges automatically after Kenji approves it and checks pass. Edit the issue body to revise the request. Changes require fresh approval.",
        kind === "member-registration" ? "公開希望日以降に掲載されます。 / Your profile will appear on or after the requested date." : "",
      ];
  const body = [tag, ...message].join("\n\n").trim();
  const comments = await github.paginate(github.rest.issues.listComments, parameters);
  const existing = comments.find((comment) => comment.user?.login === BOT && comment.body?.startsWith(tag));
  if (!existing) await github.rest.issues.createComment({ ...parameters, body });
  else if (existing.body !== body) await github.rest.issues.updateComment({ ...context.repo, comment_id: existing.id, body });
}

function allowedFiles(kind, number, files) {
  const modified = (file, path) => file.filename === path && file.status === "modified" && !file.previous_filename;
  if (kind === "genome") return files.length === 1 && modified(files[0], "_data/genomes.yml");
  if (kind === "publication") {
    const bib = files.find((file) => modified(file, "_bibliography/papers.bib"));
    return (
      !!bib &&
      files.length <= 2 &&
      files.every(
        (file) =>
          file === bib ||
          (file.status === "added" && !file.previous_filename && file.filename === `assets/img/publication_preview/submission-${number}.webp`)
      )
    );
  }
  if (kind === "resource") {
    const allowed = (file) =>
      /^_data\/(repositories\.yml|repo_about\.yml|repository_logos\.json)$/.test(file) ||
      /^assets\/repository-logos\/[A-Za-z0-9-]+\/[\w.-]+\.webp$/.test(file);
    return (
      files.length > 0 &&
      files.length <= 5 &&
      files.every((file) => allowed(file.filename) && (!file.previous_filename || allowed(file.previous_filename)))
    );
  }
  const profile = files.find((file) => file.filename.startsWith("_profiles/current_members/"));
  const login = profile?.filename.match(/^_profiles\/current_members\/([a-z0-9-]+)\.md$/)?.[1];
  if (!login || files.length > 2) return false;
  const photo = new RegExp(`^assets/img/people/member-registration-${number}-${login}\\.(?:png|jpe?g|gif|tiff?)$`);
  return files.every((file) => file.status === "added" && (file === profile || photo.test(file.filename)));
}

async function mergeSubmission({ github, context }) {
  const { pull_request: submitted, review, action, repository } = context.payload;
  const branch = submitted?.head.ref.match(/^automation\/(member-registration|resource|publication|genome)-([1-9]\d*)$/);
  if (
    context.eventName !== "pull_request_review" ||
    action !== "submitted" ||
    !branch ||
    review.user.login !== APPROVER ||
    review.state !== "approved" ||
    review.commit_id !== submitted.head.sha
  )
    return false;

  const [, kind, number] = branch;
  const base = repository.default_branch;
  const params = { ...context.repo, pull_number: submitted.number };
  const { data: pr } = await github.rest.pulls.get(params);
  for (const version of [submitted, pr]) {
    if (
      version.user.login !== BOT ||
      version.state !== "open" ||
      version.draft ||
      version.base.ref !== base ||
      version.head.repo?.full_name !== repository.full_name ||
      version.head.ref !== branch[0] ||
      version.head.sha !== review.commit_id
    )
      return false;
  }
  const files = await github.paginate(github.rest.pulls.listFiles, params);
  if (!allowedFiles(kind, number, files)) return false;
  const reviews = await github.paginate(github.rest.pulls.listReviews, params);
  const latest = reviews.findLast((item) => item.user.login === APPROVER && ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(item.state));
  if (latest?.id !== review.id || latest.state !== "APPROVED" || latest.commit_id !== review.commit_id) return false;
  const { data: issue } = await github.rest.issues.get({ ...context.repo, issue_number: Number(number) });
  if (form(issue) !== kind || ![submitted, pr].every((version) => version.body?.split(/\r?\n/, 1)[0] === marker(issue))) return false;

  // Normal protected merge, pinned to the exact head Kenji approved. No admin override.
  const { data } = await github.rest.pulls.merge({
    ...params,
    sha: review.commit_id,
    merge_method: "squash",
    commit_title: `Apply ${kind} submission #${number} (#${pr.number})`,
    commit_message: `Closes #${number}\n\nApproved by @${APPROVER} in ${review.html_url}`,
  });
  if (!data.merged) throw new Error("GitHub declined the protected merge.");
  // GITHUB_TOKEN merges do not trigger push workflows.
  await github.rest.actions.createWorkflowDispatch({ ...context.repo, workflow_id: "deploy.yml", ref: base });
  return true;
}

module.exports = { form, marker, currentSubmission, notifySubmitter, mergeSubmission };
