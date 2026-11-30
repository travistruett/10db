# A review link's address is kept in 10db's database

- **Date:** 2026-11-29
- **Amends:** `2026-11-28-reviewers-reach-a-preview-through-a-router-on-cloudflare-and-a-door-that-takes-only-signed-requests.md` (the link is shown once)

## Decision

A review link's address, `https://<label>.<domain>/#<secret>`, is stored in `review_links.url` with the link's
row, and Copy Link shows it again until the link ends (the column is cleared when the link ends or fails). It
leaves the Mac only through Create's answer and `GET /review-links/:id/url`, to the builder's own clients
(`this_mac` and `device`). It is in no DTO, event, log line, notice or card. The router still holds only the
secret's hash. New Link makes a new secret and address and ends the old one on this Mac at once; End All ends
every link.

## Why

A builder who closes the dialog loses a link they still want to send, and "make a new one" strands the first
reviewer. The address is a secret, but the data directory is unreadable to lanes and the gate (they are
sandboxed away from it), so the people who can read the column are the builder and anyone with a copy of the
database.

**The choice not taken:** the login Keychain, which keeps the address out of the database and out of backups.
It was set aside for the cost of one item per link kept in step with the row's life, and because the link's
secret is already as exposed as the builder's own session tokens in the data directory.

**The cost:** a copied database or a backup of the data directory holds working links until each expires (at
most 30 days). Mitigations: every link ends at its expiry; New Link and End All kill an address on the Mac
before the router is told; the address is cleared when a link ends.
