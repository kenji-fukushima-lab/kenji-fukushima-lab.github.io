#!/usr/bin/env bash
set -euo pipefail

repo_root=$(git rev-parse --show-toplevel)
cd "$repo_root"

rm -rf -- lighthouse-results-ci .lighthouseci
mkdir -p lighthouse-results-ci

server_log="lighthouse-results-ci/http-server.log"
python3 -u .github/scripts/serve_site.py --port 4000 >"$server_log" 2>&1 &
server_pid=$!
cleanup() {
  kill "$server_pid" 2>/dev/null || true
  wait "$server_pid" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

for _attempt in $(seq 1 60); do
  kill -0 "$server_pid" 2>/dev/null || { cat "$server_log" >&2; exit 1; }
  if curl --fail --silent --output /dev/null http://127.0.0.1:4000/; then
    break
  fi
  sleep 0.25
done
curl --fail --silent --output /dev/null http://127.0.0.1:4000/

selected_paths=${LHCI_URL_PATHS:-$(node -e 'process.stdout.write(require("./.lighthouserc.cjs").ci.collect.url.map((url) => new URL(url).pathname).join(","))')}
number_of_runs=${LHCI_NUMBER_OF_RUNS:-3}
validator=.github/scripts/validate-lighthouse-results.cjs
if ! [[ "$number_of_runs" =~ ^[1-9][0-9]*$ ]]; then
  echo "LHCI_NUMBER_OF_RUNS must be a positive integer" >&2
  exit 1
fi

collect() {
  npx --no-install lighthouse "http://127.0.0.1:4000$1" \
    --config-path=.github/lighthouse.config.cjs \
    --chrome-flags='--no-sandbox --headless=new' \
    --output=json \
    --output-path="$2" \
    --quiet
}

IFS=',' read -r -a paths <<<"$selected_paths"
measured=0
for path in "${paths[@]}"; do
  [ -n "$path" ] || continue
  slug=$(printf '%s' "$path" | sed -E 's#^/|/$##g; s#[^[:alnum:]]+#-#g')
  [ -n "$slug" ] || slug=home
  report="lighthouse-results-ci/${slug}"
  measured=$((measured + 1))
  if [ -e "${report}-1.json" ]; then
    report="${report}_${measured}"
  fi

  if [ "$number_of_runs" = 1 ]; then
    collect "$path" "${report}-1.json"
    status=0
    node "$validator" --retry-performance "${report}-1.json" || status=$?
    case "$status" in
      0) ;;
      2)
        if [ -n "${GITHUB_OUTPUT:-}" ]; then
          printf 'retried=true\n' >>"$GITHUB_OUTPUT"
        fi
        collect "$path" "${report}-2.json"
        collect "$path" "${report}-3.json"
        node "$validator" --median-performance "${report}-1.json" "${report}-2.json" "${report}-3.json"
        ;;
      *) exit "$status" ;;
    esac
    continue
  fi

  for run in $(seq 1 "$number_of_runs"); do
    output_path="${report}-${run}.json"
    collect "$path" "$output_path"
    node "$validator" "$output_path"
  done
done

if [ "$measured" = 0 ]; then
  echo "No Lighthouse routes selected" >&2
  exit 1
fi
