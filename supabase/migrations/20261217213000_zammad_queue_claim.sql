-- Serialize SupportOS queue assignment across workers, without changing ticket ownership
-- in the mirror before Zammad confirms it. The lease recovers after an interrupted worker.
alter table public.supportos_zammad_tickets
  add column if not exists queue_claim_id uuid,
  add column if not exists queue_claim_until timestamptz;
