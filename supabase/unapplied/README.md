# Migrations that were never applied to production

These files are kept for history and for the PGlite tests that build on them.
They are **not** in `supabase/migrations/`, so `supabase db push` and the
migration check do not treat them as pending.

- `20260925041707_merge_bundled_legacy_reference_data.sql` (455 KB of legacy
  reference data). The production database has no
  `supportos_bundled_legacy_migration_report` table, so this merge never ran.
- `20260925050000_normalized_content_crud.sql`. Its functions reached
  production later through `20261008114523_normalized_content_revisions`,
  `20261009082433_normalized_content_publication_rpc` and
  `20261009085144_safe_normalized_content_publication`. Applying it now would
  replace those newer function bodies with older ones.
