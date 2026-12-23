#!/usr/bin/env bash
# Makes a Developer ID certificate request and stores the issued certificate in 1Password and in a GitHub
# environment, so the private key is only on this Mac for the minutes between the two.
#
#   apple-certificate.sh request <environment>
#       makes a private key and a certificate request, and prints where to upload the request.
#   apple-certificate.sh store <environment> <downloaded.cer>
#       checks that Apple's certificate belongs to that key, saves both in 1Password, stores them as the
#       environment's secrets, and deletes the local key. Given the file 1Password holds instead of a
#       download, it stores that one again, on any Mac.
#   apple-certificate.sh store-api-key <AuthKey_XXXX.p8> <issuer id>
#       saves the App Store Connect key that notarizes releases in 1Password and the release environment.
#
# <environment> is release (public releases) or main-signing (the builds of main). Each has a
# certificate of its own, because revoking one stops every app signed with it from opening.
# The secrets are APPLE_CERTIFICATE, APPLE_CERTIFICATE_PASSWORD, APPLE_TEAM_ID, and for the API key
# APPLE_API_KEY_P8, APPLE_API_KEY and APPLE_API_ISSUER. None is printed or passed as an argument.
# GitHub never shows a secret again and an account may have only five certificates, hence the copy.
set -euo pipefail
umask 077

fail() { echo "apple-certificate.sh: $*" >&2; exit 1; }
usage() { sed -n '5,12p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }

# macOS's own openssl: `security import` on the runner cannot read a .p12 written with OpenSSL 3's defaults.
openssl=/usr/bin/openssl
keys="${TENDB_SIGNING_KEYS_DIR:-$HOME/Library/Application Support/10db-signing}"
team_pattern='^[A-Z0-9]{10}$'

environment() {
  case "${1:-}" in release | main-signing) ;; *) usage ;; esac
  folder="$keys/$1"
}

set_secret() { gh secret set "$2" --env "$1" > /dev/null || fail "gh could not store $2 in the $1 environment"; }

# Saves standard input as a 1Password document and reads it back, so nothing here is deleted on the
# strength of a copy that isn't there. A title already saved is a run that stopped after it: it is kept.
save_copy() {
  local title="$1" file="$2" secret
  secret="$(cat)"
  command -v op > /dev/null || fail "needs 1Password's command line tool: brew install 1password-cli. Nothing was changed."
  if ! op document get "$title" > /dev/null 2>&1; then
    printf '%s\n' "$secret" | op document create - --title "$title" --file-name "$file" --tags 10db > /dev/null ||
      fail "1Password did not save the copy, so nothing was changed. Unlock it, turn on Settings › Developer › Integrate with 1Password CLI, and run this again."
  fi
  [ "$(op document get "$title")" = "$secret" ] ||
    fail "1Password's document '$title' does not match, so nothing else was changed. Rename or delete it there and run this again."
}

# One field of a certificate's subject or issuer, such as OU.
name_field() { "$openssl" x509 -in "$1" -noout "-$2" -nameopt multiline,utf8 | sed -n "s/^ *$3 *= //p" | head -1; }

request() {
  environment "${1:-}"
  [ ! -e "$folder/key.pem" ] ||
    fail "a request for $1 is already waiting in $folder. Finish it with 'store', or delete that folder to start again."
  mkdir -p "$folder"
  "$openssl" req -new -newkey rsa:2048 -sha256 -nodes -subj "/CN=10db $1" \
    -keyout "$folder/key.pem" -out "$folder/10db-$1.certSigningRequest" 2> /dev/null
  echo "The request for $1 is ready:"
  echo "  $folder/10db-$1.certSigningRequest"
  echo "Upload it at https://developer.apple.com/account/resources/certificates/add"
  echo "Choose Developer ID Application (and G2 Sub-CA, if it asks), then download the certificate."
}

store() {
  environment "${1:-}"
  local downloaded="${2:-}" key="$folder/key.pem" certificate="$folder/certificate.pem" name team issuer expires title
  local request="$folder/10db-$1.certSigningRequest" copy=("$key" "$certificate")
  [ -f "$downloaded" ] || fail "no certificate at '$downloaded'"
  # The copy from 1Password holds the key beside the certificate. A request waiting here is another key's.
  if grep -q 'PRIVATE KEY' "$downloaded"; then
    key="$downloaded"
    copy=("$downloaded")
    request=""
    mkdir -p "$folder"
  fi
  [ -f "$key" ] || fail "no private key for $1 in $folder; run 'request $1' first"
  "$openssl" x509 -inform DER -in "$downloaded" -out "$certificate" 2> /dev/null ||
    "$openssl" x509 -inform PEM -in "$downloaded" -out "$certificate" 2> /dev/null ||
    fail "$downloaded is not a certificate"
  [ "$("$openssl" x509 -in "$certificate" -noout -pubkey)" = "$("$openssl" pkey -in "$key" -pubout)" ] ||
    fail "$downloaded was not issued for the $1 request. Did you download the other certificate?"
  name="$(name_field "$certificate" subject commonName)"
  team="$(name_field "$certificate" subject organizationalUnitName)"
  issuer="$(name_field "$certificate" issuer organizationalUnitName)"
  case "$name" in
    "Developer ID Application: "*) ;;
    *) fail "this is '$name', not a Developer ID Application certificate" ;;
  esac
  [[ "$team" =~ $team_pattern ]] || fail "the certificate names no team"
  [ "$issuer" = G2 ] || fail "this certificate is from Apple's older authority, which stops working on February 1, 2027. Make it again; choose G2 Sub-CA if the page asks."
  "$openssl" x509 -in "$certificate" -noout -checkend 0 > /dev/null || fail "this certificate has expired"
  expires="$("$openssl" x509 -in "$certificate" -noout -enddate | cut -d= -f2 | awk '{ print $1, $2, $4 }')"
  title="10db signing certificate, $1, expires $expires, serial $("$openssl" x509 -in "$certificate" -noout -serial | cut -d= -f2)"

  cat "${copy[@]}" | save_copy "$title" "10db-$1.pem"

  CERTIFICATE_PASSWORD="$("$openssl" rand -hex 32)"
  export CERTIFICATE_PASSWORD
  "$openssl" pkcs12 -export -inkey "$key" -in "$certificate" -name "$name" \
    -passout env:CERTIFICATE_PASSWORD -out "$folder/certificate.p12"
  base64 -i "$folder/certificate.p12" | set_secret "$1" APPLE_CERTIFICATE
  printf '%s' "$CERTIFICATE_PASSWORD" | set_secret "$1" APPLE_CERTIFICATE_PASSWORD
  printf '%s' "$team" | set_secret "$1" APPLE_TEAM_ID
  # Only what this script wrote: the folder goes when nothing else is in it.
  rm -f "$key" "$certificate" "$folder/certificate.p12" ${request:+"$request"}
  rmdir "$folder" 2> /dev/null || true
  echo "Stored '$name' in the $1 environment and deleted the local key. It expires on $expires."
  echo "The copy is in 1Password: $title"
}

store_api_key() {
  local key="${1:-}" issuer="${2:-}" id
  [ -f "$key" ] || fail "no key at '$key'"
  id="$(basename "$key" .p8)"
  id="${id#AuthKey_}"
  [[ "$id" =~ $team_pattern ]] || fail "the file should keep the name Apple gave it, AuthKey_<key id>.p8"
  [[ "$issuer" =~ ^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$ ]] || fail "'$issuer' is not an issuer id"
  grep -q 'BEGIN PRIVATE KEY' "$key" || fail "$key does not hold a private key"
  save_copy "10db App Store Connect API key $id, issuer $issuer" "AuthKey_$id.p8" < "$key"
  set_secret release APPLE_API_KEY_P8 < "$key"
  printf '%s' "$id" | set_secret release APPLE_API_KEY
  printf '%s' "$issuer" | set_secret release APPLE_API_ISSUER
  echo "Stored the App Store Connect key $id in 1Password and in the release environment. You can delete $key."
}

command="${1:-}"
[ "$#" -eq 0 ] || shift
case "$command" in
  request) [ "$#" -eq 1 ] || usage; request "$1" ;;
  store) [ "$#" -eq 2 ] || usage; store "$1" "$2" ;;
  store-api-key) [ "$#" -eq 2 ] || usage; store_api_key "$1" "$2" ;;
  *) usage ;;
esac
