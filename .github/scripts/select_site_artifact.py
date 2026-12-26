#!/usr/bin/env python3
"""Find a successful main-branch build artifact without rebuilding the site."""

import json
import os
import re
import urllib.request

RUN_ID = re.compile(r"[1-9][0-9]*")


def artifact_for_run(run, artifacts, repository):
    head_repository = run.get("head_repository")
    sha = run.get("head_sha")
    if (
        run.get("conclusion") != "success"
        or run.get("event") not in ("push", "schedule", "workflow_dispatch")
        or run.get("head_branch") not in ("main", "master")
        or not isinstance(head_repository, dict)
        or head_repository.get("full_name") != repository
        or not RUN_ID.fullmatch(str(run.get("id")))
        or not isinstance(sha, str)
        or not re.fullmatch(r"[0-9a-f]{40}", sha)
    ):
        return None
    name = f"production-site-{sha}"
    for artifact in artifacts:
        if artifact.get("name") == name and artifact.get("expired") is False:
            return {"run_id": str(run["id"]), "sha": sha, "artifact": name, "found": "true"}
    return None


def main():
    repository = os.environ["GITHUB_REPOSITORY"]

    def get(path):
        request = urllib.request.Request(
            f"https://api.github.com/repos/{repository}/{path}",
            headers={"Authorization": f"Bearer {os.environ['GITHUB_TOKEN']}", "Accept": "application/vnd.github+json"},
        )
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.load(response)

    def iter_run_artifacts(run):
        # Defer the API call until artifact_for_run accepts the run metadata.
        yield from get(f"actions/runs/{run['id']}/artifacts?per_page=100")["artifacts"]

    source_run = os.environ.get("SOURCE_RUN_ID", "")
    if source_run:
        if not RUN_ID.fullmatch(source_run):
            raise ValueError("Invalid source run ID")
        source = get(f"actions/runs/{source_run}")
        if str(source.get("id")) != source_run:
            raise ValueError("Deploy response does not match the source run ID")
        runs = [source]
    else:
        runs = get("actions/workflows/deploy.yml/runs?branch=main&status=success&per_page=20")["workflow_runs"]
    selected = None
    for run in runs:
        selected = artifact_for_run(run, iter_run_artifacts(run), repository)
        if selected:
            break
    if not selected:
        if not source_run:
            raise RuntimeError("No unexpired production site. Run Deploy site first, then retry Link health.")
        print("This run did not produce a site artifact; no external-link scan is needed.")
        selected = {"found": "false"}
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        for key, value in selected.items():
            output.write(f"{key}={value}\n")


if __name__ == "__main__":
    main()
