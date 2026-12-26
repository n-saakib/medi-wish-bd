#!/usr/bin/env bash
# The one deployment script: a rehearsal, the release runner and the server all run it, always as "bash hosted.sh",
# from a folder unpacked from the backend image (never from the repository). Operator page: hosted-testing.md.
set -Eeuo pipefail
umask 077
cd "$(dirname "$0")"

envFile=${MEDI_WISH_ENV:-/etc/medi-wish/hosted.env}
export MEDI_WISH_STATE=${MEDI_WISH_STATE:-/var/lib/medi-wish}
state=$MEDI_WISH_STATE # version, unfinished, checked, ca.crt, dumps/, messages/
registry=ghcr.io/n-saakib/medi-wish-bd
noWeb=(--spring.main.web-application-type=none --spring.main.keep-alive=false)
step='' hint='See the message above.'

die() { echo "STOPPED at: $step. $1" >&2 && exit 1; }
# Inside a subshell only leave: the caller's trap then reports once.
trap '((BASH_SUBSHELL)) && exit 1; die "$hint"' ERR

compose() { docker compose --env-file "$envFile" -f compose.hosted.yaml "$@"; }
# The value of one setting, read as text: the file is never run as shell code.
setting() { sed -n "s/^$1=//p" "$envFile" | tail -n1 | tr -d '\r'; }
now() { date -u +%Y%m%dT%H%M%SZ; }
# Names of the dumps of deployments, oldest first (they start with their UTC time). "before-restore-" ones are not listed.
dumps() { (cd "$state/dumps" && compgen -G '[0-9]*.dump' | sort) || true; }
hasDump() { compgen -G "$state/dumps/*.dump" >/dev/null; }
refuseUnfinished() { [[ ! -e $state/unfinished ]] || die 'The database may be half changed: run "restore" (first deployment: "deploy").'; }
# Commands without a SHA use the version that goes with the data.
useVersion() { [[ -f $state/version ]] || die 'Nothing is deployed yet.' && version=$(<"$state/version"); }

# Step 1: the commit, the settings (only their names are ever printed) and the compose file.
settings() {
  step='checking the settings' hint="Fix $envFile; nothing was changed."
  [[ $1 =~ ^[0-9a-f]{40}$ ]] || die 'Give the full 40-character commit SHA.'
  [[ -f $envFile ]] || die "There is no $envFile: run prepare first."
  local name
  while IFS='=' read -r name _; do
    [[ $name =~ ^[A-Z] ]] || continue
    [[ $(setting "$name") == *[![:space:]]* ]] || die "$name is missing or blank in $envFile."
  done <hosted.env.example
  host=$(setting MEDI_WISH_HOST)
  export MEDI_WISH_SHA=$1
  # Made before the first compose run, else Docker would create a folder of this name.
  [[ -e $state/ca.crt ]] || { : >"$state/ca.crt"; chmod 644 "$state/ca.crt"; }
  compose config -q
}

# Step 2: every image is here (pulled if not), and the frontend was built for this hostname.
images() {
  step='getting the images' hint='Check the SHA and "docker login ghcr.io"; the running site is unchanged.'
  local list image url
  list=$(compose config --images)
  for image in $list; do docker image inspect "$image" >/dev/null 2>&1 || docker pull -q "$image"; done
  [[ $host != *.localhost ]] || return 0
  url=$(docker image inspect -f '{{index .Config.Labels "medi-wish.api-url"}}' "$registry/frontend:$MEDI_WISH_SHA")
  [[ $url == "https://$host" ]] ||
    die "The frontend image was built for '$url', not https://$host. A wrong hostname needs images from a newer commit."
}

# The files of this version, out of its backend image; "start", "rollback" and "restore" keep the newer script.
# Containers read them as other users, hence mode 644.
unpack() {
  step='unpacking the files' hint='Run the same command again.'
  docker run --rm --entrypoint tar "$registry/backend:$MEDI_WISH_SHA" -C /app/hosted "$@" -c . | tar -x
  chmod 644 ./*
}

# Step 4. Old one-off containers are removed too, so no earlier migration keeps writing.
stopApps() {
  step='stopping the site' hint='Run the command again; "bash hosted.sh start" brings the site back.'
  local oneOff
  oneOff=$(docker ps -aq --filter label=com.docker.compose.project=medi-wish-hosted --filter label=com.docker.compose.oneoff=True)
  [[ -z $oneOff ]] || docker rm -f $oneOff >/dev/null
  compose stop frontend backend
}

# One complete dump: written as .part, read back, then renamed.
dump() {
  local file=$state/dumps/$1
  rm -f "$state"/dumps/*.dump.part
  compose exec -T postgres pg_dump -U postgres -Fc medi_wish </dev/null >"$file.part"
  compose exec -T postgres pg_restore --list <"$file.part" >/dev/null
  mv "$file.part" "$file"
}

# Step 7. Caddy is recreated last, so that it reads a new Caddyfile.
up() {
  step='starting the site' hint=$1
  compose up -d --wait --wait-timeout 360
  compose up -d --no-deps --force-recreate caddy
}

# A one-off container that reaches Caddy under the public name. Only a *.localhost rehearsal trusts Caddy's own root;
# no certificate check is ever switched off.
oneOffJourney() {
  local ca=()
  [[ $host != *.localhost ]] || ca=(-e NODE_EXTRA_CA_CERTS=/ca.crt)
  compose run --rm -T "${ca[@]}" journey "$@" </dev/null
}

# Step 8. A version that passes is one that "rollback" may return to.
check() {
  step='checking the site'
  hint='Wait for the certificate, then "bash hosted.sh check". "sudo docker logs medi-wish-hosted-caddy-1" names a certificate problem.'
  if [[ $host == *.localhost ]]; then
    local tries=30
    until compose exec -T caddy cat /data/caddy/pki/authorities/local/root.crt </dev/null >"$state/ca.crt" 2>/dev/null; do
      ((--tries)) || die 'Caddy made no root certificate.'
      sleep 1
    done
  fi
  oneOffJourney node /journey.ts check "https://$host"
  useVersion
  [[ -f $state/checked && $(tail -n1 "$state/checked") == "$version" ]] || echo "$version" >>"$state/checked"
}

# Step 9: what runs, and only the newest three deployment dumps are kept.
finish() {
  step='tidying up' hint='The site runs; nothing is needed.'
  local name
  for name in backend frontend; do
    echo "$name $(docker image inspect -f '{{.Id}}{{range .RepoDigests}} {{.}}{{end}}' "$registry/$name:$MEDI_WISH_SHA")"
  done
  dumps | head -n -3 | while IFS= read -r name; do rm "$state/dumps/$name"; done
}

# Once, as root on a new server: swap, the state folders, message cleanup and the settings file. Prints no value.
prepare() {
  hint='Run it once, as root: bash hosted.sh prepare <hostname> <bucket>.'
  [[ ! -e $envFile ]] || die "$envFile already exists; it is left as it is."
  [[ $# == 2 && $1 =~ ^[a-z0-9.-]+$ && $2 =~ ^[a-z0-9.-]+$ && $(id -u) == 0 && $(uname) == Linux ]] || die "$hint"
  if [[ -z $(swapon --show --noheadings) ]]; then
    fallocate -l 2G /swapfile
    chmod 600 /swapfile
    mkswap /swapfile
    swapon /swapfile
    echo '/swapfile none swap sw 0 0' >>/etc/fstab
  fi
  echo 'vm.swappiness=10' >/etc/sysctl.d/99-medi-wish.conf
  sysctl -q -p /etc/sysctl.d/99-medi-wish.conf
  mkdir -p "$state/dumps" "$(dirname "$envFile")"
  # Captured messages older than 7 days are deleted every day; the folder belongs to the backend's user.
  echo "d $state/messages 0700 10001 10001 m:7d" >/etc/tmpfiles.d/medi-wish.conf
  systemd-tmpfiles --create /etc/tmpfiles.d/medi-wish.conf
  local line
  while IFS= read -r line; do
    case $line in
      MEDI_WISH_HOST=) line+=$1 ;;
      APP_STORAGE_S3_BUCKET=) line+=$2 ;;
      POSTGRES_PASSWORD= | DB_PASSWORD=) line+=$(openssl rand -hex 24) ;;
      APP_AUTH_JWT_SECRET=) line+=$(openssl rand -base64 32) ;;
    esac
    printf '%s\n' "$line"
  done <hosted.env.example >"$envFile.tmp"
  mv "$envFile.tmp" "$envFile"
  echo "Prepared $envFile. Next: bash hosted.sh deploy <sha>"
}

deploy() {
  settings "$1"
  step=deploy
  [[ ! -e $state/unfinished ]] || ! hasDump ||
    die 'The database may be half changed: run "restore".'
  if [[ -z ${MEDI_WISH_UNPACKED:-} ]]; then
    local free
    free=$(df --output=avail -k "$state" | tail -n1)
    ((free >= 3 * 1024 * 1024)) || die 'Less than 3 GB is free: remove old images with "sudo docker image prune -a".'
  fi
  images
  # Go on with the target version's own files and script.
  if [[ -z ${MEDI_WISH_UNPACKED:-} ]]; then
    unpack
    MEDI_WISH_UNPACKED=1 exec bash hosted.sh deploy "$1"
  fi

  step='starting PostgreSQL' hint='Read "sudo docker logs medi-wish-hosted-postgres-1"; the running site is unchanged.'
  compose up -d --wait --wait-timeout 360 postgres
  stopApps
  if [[ -f $state/version ]]; then
    step='dumping the database'
    hint='The data is unchanged: "deploy" again, or "bash hosted.sh start" for the old version.'
    dump "$(now)-$(<"$state/version").dump"
  fi

  step='migration' hint='The database may be half changed: run "bash hosted.sh restore".'
  hasDump || hint='There was no data yet: run "deploy" again.'
  touch "$state/unfinished"
  # The application's 3 s statement limit is too short for a migration.
  compose run --rm --no-deps -T \
    -e SPRING_DATASOURCE_URL='jdbc:postgresql://postgres:5432/medi_wish?connectTimeout=5&socketTimeout=600' \
    backend "${noWeb[@]}" </dev/null
  echo "$1" >"$state/version"
  rm "$state/unfinished"

  up 'Read "sudo docker logs medi-wish-hosted-backend-1". Then "deploy" again, or go back: "rollback" if the migration only added things, else "restore".'
  check
  finish
}

start() {
  refuseUnfinished
  useVersion
  settings "$version"
  images
  unpack --exclude=./hosted.sh
  up 'Read "sudo docker logs medi-wish-hosted-backend-1", then "start" again or "rollback".'
  check
}

# Only the program goes back: no dump, no migration.
rollback() {
  refuseUnfinished
  useVersion
  local target=$1
  hint='Nothing was changed.'
  if [[ -z $target ]]; then
    target=$(grep -vxF -- "$version" "$state/checked" 2>/dev/null | tail -n1 || true)
    [[ -n $target ]] || die 'There is no other checked version to go back to.'
  fi
  grep -qxF -- "$target" "$state/checked" 2>/dev/null ||
    die 'Only a version that passed "check" since the last restore can be rolled back to.'
  settings "$target"
  images
  unpack --exclude=./hosted.sh
  stopApps
  echo "$target" >"$state/version"
  up 'Read the backend log, then "bash hosted.sh start".'
  check
}

restore() {
  local name=${1##*/} file sha answer=''
  step='restore: choosing the dump' hint='Nothing was changed.'
  echo 'Dumps:'
  (cd "$state/dumps" && compgen -G '*.dump' | sort) || true
  [[ -n $name ]] || name=$(dumps | tail -n1)
  [[ -f $state/dumps/$name && $name =~ -([0-9a-f]{40})\.dump$ ]] || die 'There is no such complete dump.'
  sha=${BASH_REMATCH[1]} file=$state/dumps/$name
  settings "$sha"
  step='restore: reading the dump' hint='This dump cannot be read; nothing was changed.'
  compose run --rm --no-deps -T --entrypoint pg_restore postgres --list <"$file" >/dev/null
  step='restore: confirmation'
  echo "Restoring $name: everything newer than it is lost. Type RESTORE to go on:"
  read -r answer || true
  [[ $answer == RESTORE ]] || die 'Not confirmed; nothing was changed.'
  images
  unpack --exclude=./hosted.sh
  step='starting PostgreSQL' hint='Run "restore" again, or "bash hosted.sh start".'
  compose up -d --wait --wait-timeout 360 postgres
  stopApps
  # A half changed database is not worth keeping.
  if [[ ! -e $state/unfinished && -f $state/version ]]; then
    step='dumping the present state'
    dump "before-restore-$(now)-$(<"$state/version").dump"
  fi
  step='restore: loading the dump' hint="Run it again with the same file: bash hosted.sh restore $name"
  touch "$state/unfinished"
  : >"$state/checked"
  compose exec -T postgres pg_restore -U postgres --clean --if-exists --create --exit-on-error -d postgres <"$file"
  echo "$sha" >"$state/version"
  rm "$state/unfinished"
  up 'The data is restored: "bash hosted.sh start".'
  check
  finish
}

# The first Admin, by the application's own one-off command, with both apps stopped to save memory.
admin() {
  refuseUnfinished
  [[ -n $1 ]] || die 'Usage: bash hosted.sh admin <username>'
  useVersion
  settings "$version"
  stopApps
  step='first Admin'
  local code=0
  compose run --rm --no-deps -T backend "${noWeb[@]}" --app.provisioning.first-admin-username="$1" </dev/null || code=$?
  up 'Run "bash hosted.sh start", then "admin" again.'
  exit "$code"
}

main() {
  step=${1:-}
  case $step in
    prepare) prepare "${@:2}" ;;
    deploy) deploy "${2:-}" ;;
    check) useVersion; settings "$version"; check ;;
    start) start ;;
    rollback) rollback "${2:-}" ;;
    restore) restore "${2:-}" ;;
    admin) admin "${2:-}" ;;
    journey)
      useVersion
      settings "$version"
      step='journey' hint='See the FAIL line above.'
      oneOffJourney
      ;;
    *)
      echo 'Usage: bash hosted.sh prepare <host> <bucket> | deploy <sha> | check | start | rollback [sha] | restore [file] | admin <username> | journey' >&2
      exit 2
      ;;
  esac
}
# One line, so the whole script has been read before "deploy" overwrites it.
main "$@"; exit
