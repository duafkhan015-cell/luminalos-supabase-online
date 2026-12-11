# LuminalOS Supabase Online

This repository is the hosted, Supabase-connected edition. Visitors must enter a one-time access code to open the embedded LuminalOS site. The administrator panel remains protected by the separate administrator code.

The standalone Chromebook/download edition remains at [luminalos-online](https://github.com/duafkhan015-cell/luminalos-online).

## Hosted site

GitHub Pages is enabled with the Actions workflow in this repository.

The GitHub Pages site will be published at:

https://duafkhan015-cell.github.io/luminalos-supabase-online/

If Pages has not been enabled yet, open **Settings → Pages** and select **GitHub Actions** as the publishing source. The included workflow deploys the root `index.html`.

## Supabase backend

The page uses the existing Supabase project configuration in `index.html`. The project’s private admin code and code-hashing pepper are stored in Supabase Edge Function secrets, never in this repository.

The repository includes the Supabase schema, function source, and migration. The live Supabase service has not been changed by copying these files. For expiring/limited-use access codes and role-based admin controls to work online, run `supabase/migrations/20261210000000_admin_code_limits.sql` in the Supabase SQL Editor, then deploy `supabase/functions/luminal-api/index.ts`.

Visitor codes are one-time by default. Admin roles are owner, admin, and moderator; the first administrator created on a fresh schema becomes the owner. Existing project administrators should be reviewed before applying the migration.

## Limits

The original Lumimc site remains hosted separately and needs internet access. A public static HTML page can be inspected, but visitor-code validation for this edition is checked by Supabase. The admin code and code pepper must remain private Edge Function secrets.
