const assert = require("node:assert/strict");
const test = require("node:test");
const { form, marker, currentSubmission, notifySubmitter, mergeSubmission } = require("../../.github/scripts/submission.cjs");

function fixture(kind = "resource") {
  const heading = {
    "member-registration": "公開希望日 / Publication Date (YYYY-MM-DD, Asia/Tokyo)",
    resource: "掲載操作 / Resource action",
    publication: "論文の操作 / Publication action",
    genome: "ゲノムの操作 / Genome action",
  }[kind];
  const issue = { number: 23, state: "open", user: { login: "member" }, body: `### ${heading}\r\n\r\nvalue` };
  const repository = { full_name: "lab/site", default_branch: "main" };
  const pr = {
    number: 24,
    state: "open",
    draft: false,
    user: { login: "github-actions[bot]" },
    base: { ref: "main" },
    head: { ref: `automation/${kind}-23`, repo: repository, sha: "approved" },
    body: marker(issue) + "\n\nCloses #23",
  };
  const review = {
    id: 99,
    user: { login: "kfuku52" },
    state: "approved",
    commit_id: "approved",
    html_url: "https://github.com/lab/site/pull/24#pullrequestreview-99",
  };
  const context = {
    repo: { owner: "lab", repo: "site" },
    eventName: "pull_request_review",
    payload: { action: "submitted", repository, pull_request: structuredClone(pr), review: structuredClone(review) },
  };
  const files = {
    "member-registration": [
      { filename: "_profiles/current_members/member.md", status: "added" },
      { filename: "assets/img/people/member-registration-23-member.jpg", status: "added" },
    ],
    resource: [
      { filename: "_data/repositories.yml", status: "modified" },
      { filename: "assets/repository-logos/lab/tool.webp", status: "removed" },
    ],
    publication: [
      { filename: "_bibliography/papers.bib", status: "modified" },
      { filename: "assets/img/publication_preview/submission-23.webp", status: "added" },
    ],
    genome: [{ filename: "_data/genomes.yml", status: "modified" }],
  }[kind];
  const state = { issue, pr, files, reviews: [{ ...review, state: "APPROVED" }], comments: [], writes: [] };
  const write = (op, result) => async (params) => {
    state.writes.push([op, params]);
    return { data: result };
  };
  const pulls = { get: async () => ({ data: pr }), listReviews: () => {}, listFiles: () => {}, merge: write("merge", { merged: true }) };
  const issues = {
    get: async () => ({ data: issue }),
    listComments: () => {},
    getLabel: async () => ({}),
    createLabel: write("new-label"),
    update: write("title"),
    addLabels: write("label"),
    createComment: write("create"),
    updateComment: write("update"),
  };
  const actions = { createWorkflowDispatch: write("dispatch") };
  const github = {
    rest: { issues, pulls, actions },
    paginate: async (endpoint) => {
      if (endpoint === pulls.listReviews) return state.reviews;
      if (endpoint === pulls.listFiles) return state.files;
      if (endpoint === issues.listComments) return state.comments;
      throw new Error("Unexpected endpoint");
    },
  };
  return { context, github, state };
}

function issueEvent(kind) {
  const data = fixture(kind);
  data.context.eventName = "issues";
  data.context.payload = { action: "opened", issue: structuredClone(data.state.issue) };
  return data;
}

for (const kind of ["resource", "member-registration", "publication", "genome"]) {
  test(`${kind} issue creates or updates one status and requires a current open snapshot`, async () => {
    const data = issueEvent(kind);
    const { state, context } = data;
    assert.equal(form(state.issue), kind);
    assert.equal(await currentSubmission(data), true);
    await notifySubmitter({ ...data, url: "https://github.com/lab/site/pull/24" });
    const body = state.writes.at(-1)[1].body;
    assert.match(body, /pull\/24/);
    assert.match(body, /@kfuku52/);
    state.comments.push({ id: 1, user: { login: "member" }, body }, { id: 2, user: { login: "github-actions[bot]" }, body });
    context.payload.action = "edited";
    await notifySubmitter({ ...data, error: "Invalid input" });
    assert.equal(state.writes.at(-1)[0], "update");
    assert.equal(state.writes.at(-1)[1].comment_id, 2);
    state.issue.body += "\nnew";
    assert.equal(await currentSubmission(data), false);
    context.payload.issue.body = state.issue.body;
    context.payload.action = "reopened";
    assert.equal(await currentSubmission(data), true);
    state.issue.state = "closed";
    assert.equal(await currentSubmission(data), false);
  });

  test(`${kind} merges only the reviewed SHA then dispatches production from main`, async () => {
    const data = fixture(kind);
    assert.equal(await mergeSubmission(data), true);
    const { writes } = data.state;
    assert.deepEqual(
      writes.map(([op]) => op),
      ["merge", "dispatch"]
    );
    assert.equal(writes[0][1].sha, "approved");
    assert.equal(writes[0][1].pull_number, 24);
    assert.match(writes[0][1].commit_message, /Closes #23/);
    assert.equal(writes[1][1].ref, "main");
    assert.equal(writes[1][1].workflow_id, "deploy.yml");
  });
}

test("no automatic merge on a changed, closed, unrelated, unauthorized or unreviewed submission", async () => {
  for (const mutate of [
    (d) => (d.context.eventName = "pull_request"),
    (d) => (d.context.payload.review.user.login = "member"),
    (d) => (d.context.payload.review.state = "commented"),
    (d) => (d.context.payload.review.commit_id = "old"),
    (d) => (d.context.payload.action = "dismissed"),
    (d) => (d.state.issue.state = "closed"),
    (d) => (d.state.issue.body += "\nedit"),
    (d) => (d.state.issue.user.login = "outsider"),
    (d) => (d.state.pr.body = "edited"),
    (d) => (d.state.pr.user.login = "outsider"),
    (d) => (d.state.pr.head.sha = "new"),
    (d) => (d.state.pr.head.ref = "automation/profile-23"),
    (d) => (d.state.pr.head.repo = { full_name: "other/site" }),
    (d) => (d.state.pr.base.ref = "other"),
    (d) => (d.state.pr.draft = true),
    (d) => (d.state.pr.state = "closed"),
    (d) => (d.state.reviews[0].state = "DISMISSED"),
    (d) => (d.state.reviews[0].user.login = "outsider"),
    (d) => d.state.reviews.push({ ...d.state.reviews[0], id: 100, state: "CHANGES_REQUESTED" }),
    (d) => d.state.files.push({ filename: ".github/workflows/deploy.yml" }),
    (d) => (d.state.files[0].previous_filename = "_config.yml"),
    (d) => (d.state.files = []),
  ]) {
    const data = fixture();
    mutate(data);
    assert.equal(await mergeSubmission(data), false, mutate.toString());
    assert.deepEqual(data.state.writes, []);
  }
});

test("registration cannot replace profiles, edit another photo or include a Resources change", async () => {
  for (const mutate of [
    (files) => (files[0].status = "modified"),
    (files) => (files[1].filename = "assets/img/people/member-registration-36-member.jpg"),
    (files) => (files[1].filename = "_data/repositories.yml"),
  ]) {
    const data = fixture("member-registration");
    mutate(data.state.files);
    assert.equal(await mergeSubmission(data), false);
    assert.deepEqual(data.state.writes, []);
  }
});

test("a rejected protected merge cannot dispatch a deployment", async () => {
  const data = fixture();
  data.github.rest.pulls.merge = async () => ({ data: { merged: false } });
  await assert.rejects(mergeSubmission(data), /declined/);
  assert.deepEqual(data.state.writes, []);
});

test("simultaneous submissions can create the same label and title only the default issue", async () => {
  const data = issueEvent("resource");
  data.context.payload.issue.title = "[Resources] ";
  const { issues } = data.github.rest;
  let attempts = 0;
  issues.getLabel = async () => {
    if (++attempts === 1) throw Object.assign(new Error("missing"), { status: 404 });
  };
  issues.createLabel = async () => {
    throw Object.assign(new Error("exists"), { status: 422 });
  };
  await notifySubmitter({ ...data, url: "https://github.com/lab/site/pull/24", title: "Add lab/tool on Resources" });
  assert.equal(attempts, 2);
  assert.deepEqual(
    data.state.writes.map(([op]) => op),
    ["label", "title", "create"]
  );
});

test("publication and genome reviews cannot authorize other data, deletions, renames or unrelated images", async () => {
  for (const [kind, change] of [
    ["publication", (files) => files.shift()],
    ["publication", (files) => (files[1].filename = "assets/img/publication_preview/submission-24.webp")],
    ["publication", (files) => (files[1].status = "modified")],
    ["publication", (files) => (files[0].status = "removed")],
    ["genome", (files) => (files[0].previous_filename = "_config.yml")],
    ["genome", (files) => (files[0].filename = "_bibliography/papers.bib")],
    ["genome", (files) => files.push({ filename: "_config.yml", status: "modified" })],
  ]) {
    const data = fixture(kind);
    change(data.state.files);
    assert.equal(await mergeSubmission(data), false);
    assert.deepEqual(data.state.writes, []);
  }
  const noImage = fixture("publication");
  noImage.state.files.pop();
  assert.equal(await mergeSubmission(noImage), true);
});

test("ambiguous forms cannot enter the submission workflow", async () => {
  const data = issueEvent("genome");
  data.context.payload.issue.body += "\n### 論文の操作 / Publication action\n追加 / Add";
  assert.equal(await currentSubmission(data), false);
  assert.deepEqual(data.state.writes, []);
});
