# Scholgy.net Supabase Online

This is the Supabase-connected hosted Scholgy edition. It is an original coastal-city workspace with visitor-code access and a separate administrator sign-in. It does not embed Lumimc or copy its content. The visual style uses original colors, layout and CSS inspired by a neon sunset open-world game atmosphere; no GTA logos, characters or artwork are included.

## Features

- Required visitor-code gate, separate admin sign-in
- Visitor stats, search, ban/unban, activity and report export
- One-time code generation and revoke tools
- Original home screen and app catalog
- Arcade mini-games, local Notes, Task Board, Focus Timer and Calculator
- In-page Web Viewer, quick links, theme controls, fullscreen and HUD shortcuts
- Optional prompt library

## Hosted site

https://duafkhan015-cell.github.io/luminalos-supabase-online/

The Pages workflow deploys the root `index.html`. GitHub Pages is enabled with Actions.

## Supabase backend

This page uses the existing Supabase project configuration in `index.html`. Private admin and code-hashing secrets stay in Supabase Edge Function secrets. The repository includes the database schema, Edge Function source and migration.

The live Supabase service has not been updated with the new migration/function yet. Apply `supabase/migrations/20261210000000_admin_code_limits.sql` in the Supabase SQL Editor, then deploy `supabase/functions/luminal-api/index.ts`, to enable expiration, multi-use codes and owner/admin/moderator roles. Until then, the existing online visitor-code gate and basic admin functions remain in use; advanced controls stay hidden.

## Chromebook/download project

The separate Chromebook/download version is [luminalos-online](https://github.com/duafkhan015-cell/luminalos-online). If this Supabase edition is opened as a downloaded file, it also has a local mode; local records do not sync across devices. Those local codes are visible in this public HTML source and are only a basic gate.