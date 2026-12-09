/**
 * Legacy `hermes-coven` adapter shim retained as pinned migration/test
 * material for pre-1.0.3 manifests. Current Cave scaffolds the accepted native
 * `hermes --query` adapter and does not auto-install this shim.
 *
 * Why it existed: the older Coven harness appended the user prompt as a
 * POSITIONAL argument behind an options terminator, i.e.
 * `hermes chat <prefix…> -- "<p>"`. But `hermes chat` has no positional
 * prompt slot — the query is only accepted via `-q/--query <value>` — so the
 * raw invocation fails with:
 *     hermes chat: error: argument -q/--query: expected one argument
 * The shim captures the trailing positional prompt and re-emits it as the
 * inline value of `-q`. Keep this byte-for-byte in sync with
 * OpenCoven/coven-runtimes:shims/hermes-coven. Its embedded comments describe
 * that historical installer contract and are intentionally left byte-identical.
 *
 * @deprecated Legacy migration/test fixture only; current Cave uses the native
 * Hermes 1.0.3 adapter.
 */
export const HERMES_COVEN_SHIM = `#!/usr/bin/env bash
# hermes-coven — adapter shim so the Coven harness can drive \`hermes chat\`.
# Installed automatically by Cave after Hermes setup. Keep in sync with
# OpenCoven/coven-runtimes:shims/hermes-coven.
set -euo pipefail

pre=()
prompt=""
seen_term=0

for arg in "$@"; do
  if [[ "$seen_term" -eq 0 && "$arg" == "--" ]]; then
    seen_term=1
    continue
  fi
  if [[ "$seen_term" -eq 1 ]]; then
    if [[ -z "$prompt" ]]; then prompt="$arg"; else prompt="$prompt $arg"; fi
  else
    pre+=("$arg")
  fi
done

strip_query() {
  cleaned=()
  local skip_next=0 a
  for a in "$@"; do
    if [[ "$skip_next" -eq 1 ]]; then
      skip_next=0
      continue
    fi
    case "$a" in
      -q|--query)
        skip_next=1
        continue
        ;;
      -q=*|--query=*)
        continue
        ;;
      *)
        cleaned+=("$a")
        ;;
    esac
  done
}

strip_query \${pre[@]:+"\${pre[@]}"}

if [[ -n "\${prompt//[[:space:]]/}" ]]; then
  exec hermes \${cleaned[@]:+"\${cleaned[@]}"} -q "$prompt"
else
  exec hermes \${cleaned[@]:+"\${cleaned[@]}"}
fi
`;
