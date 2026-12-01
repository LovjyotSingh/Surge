#!/usr/bin/env bash
# Usage: check-no-secrets-in.sh LOGFILE
# Exit 1 if any secret value from SURGE_SECRETS_DIR (docker/secrets) appears in LOGFILE, naming only the secret's
# file, never its value. The values checked: every one-line file (the passwords and keys), and the private members
# (d, p, q, dp, dq, qi) of the .jwk files. Exit 0 if none does.
# A value is handed to grep on its standard input, so it is never on a command line.
set -euo pipefail
# The path is made absolute before lib.sh changes into the repository root, so a relative LOGFILE keeps working.
[ $# -eq 1 ] && [ -r "$1" ] || { echo "usage: check-no-secrets-in.sh LOGFILE" >&2; exit 1; }
log=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
[ -d "$SURGE_SECRETS_DIR" ] || die "$SURGE_SECRETS_DIR does not exist"

found=0
leaks() { # the value comes in on stdin
    grep -Fq -f - -- "$log"
}
for file in "$SURGE_SECRETS_DIR"/*; do
    [ -f "$file" ] || continue
    name=$(basename "$file")
    case $name in
        *.jwk | *.json)
            while IFS= read -r value; do
                [ ${#value} -ge 8 ] || continue
                if printf '%s\n' "$value" | leaks; then
                    printf 'secret from %s found in %s\n' "$name" "$log" >&2
                    found=1
                    break
                fi
            done < <(tr -d '\r\n' < "$file" | grep -oE '"(d|p|q|dp|dq|qi)" *: *"[^"]+"' | sed -E 's/^"[a-z]+" *: *"//; s/"$//')
            ;;
        *)
            # One line (a trailing newline does not count): a password or key. Multi-line files are ACLs and
            # definitions, which hold hashes.
            [ "$(grep -c '' < "$file")" -le 1 ] || continue
            value=$(tr -d '\r\n' < "$file")
            [ ${#value} -ge 8 ] || continue
            if printf '%s\n' "$value" | leaks; then
                printf 'secret from %s found in %s\n' "$name" "$log" >&2
                found=1
            fi
            ;;
    esac
done
exit "$found"
