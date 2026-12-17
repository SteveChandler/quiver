# Sourced by the disposable-database smoke scripts, which set source_url.
# Moves the password from source_url to PGPASSWORD, so that it is never in argv.
if [[ "$source_url" =~ ^(postgresql://[^:/@]*):([^/]*)@([^@]*)$ ]]; then
  encoded="${BASH_REMATCH[2]}"
  source_url="${BASH_REMATCH[1]}@${BASH_REMATCH[3]}"
  export PGPASSWORD="$(printf '%b' "${encoded//\%/\\x}")"
  unset encoded
elif [[ "$source_url" =~ ^postgresql://[^@/]*: ]]; then
  echo "Percent-encode special characters in the local database password." >&2
  exit 2
fi
