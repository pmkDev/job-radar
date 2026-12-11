#!/bin/sh
# Installs (default) or removes (--remove) the optional pre-commit hook of this clone.
# The installed hook only calls scripts/hooks/pre-commit, so updates to it apply without reinstalling.
# An existing pre-commit hook that this script did not write is never overwritten or removed.
marker="# job-radar optional pre-commit hook"
if [ -n "$(git config --get core.hooksPath)" ]; then
  echo "core.hooksPath is set; this script only manages the hook of this clone's .git/hooks and will not touch a shared hooks directory." >&2
  exit 1
fi
hook=$(git rev-parse --git-path hooks/pre-commit) || exit 1

if [ "$1" = "--remove" ]; then
  if [ ! -e "$hook" ]; then
    echo "No pre-commit hook installed."
  elif grep -q "$marker" "$hook"; then
    rm "$hook" || exit 1
    echo "Removed $hook"
  else
    echo "$hook was not installed by job-radar; left untouched." >&2
    exit 1
  fi
  exit 0
fi

if [ -e "$hook" ] && ! grep -q "$marker" "$hook"; then
  echo "$hook already exists and was not installed by job-radar; left untouched." >&2
  exit 1
fi
mkdir -p "$(dirname "$hook")"
cat > "$hook" <<HOOK
#!/bin/sh
$marker
target="\$(git rev-parse --show-toplevel)/scripts/hooks/pre-commit"
[ -x "\$target" ] || exit 0
exec "\$target" "\$@"
HOOK
chmod +x "$hook"
echo "Installed $hook"
