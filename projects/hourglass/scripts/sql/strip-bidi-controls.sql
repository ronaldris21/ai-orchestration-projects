-- CLK-155: one-off cleanup of rows stored before the input boundary stripped bidirectional controls
-- (U+202A-U+202E, U+2066-U+2069). Idempotent: every UPDATE only touches rows that still contain one, so a second run
-- changes nothing. A name whose stripped form would collide with another name (unique per workspace, and per client
-- for projects) is left alone: list those with the "still dirty" query in docs/operations.md and rename them by hand.
-- Run inside one transaction: psql -1 -f scripts/sql/strip-bidi-controls.sql
UPDATE time_entries
SET description = btrim(regexp_replace(description, '[‪-‮⁦-⁩]', '', 'g'))
WHERE description ~ '[‪-‮⁦-⁩]';

UPDATE time_entry_tombstones
SET description = btrim(regexp_replace(description, '[‪-‮⁦-⁩]', '', 'g'))
WHERE description ~ '[‪-‮⁦-⁩]';

UPDATE clients c
SET name = btrim(regexp_replace(c.name, '[‪-‮⁦-⁩]', '', 'g'))
WHERE c.name ~ '[‪-‮⁦-⁩]'
  AND btrim(regexp_replace(c.name, '[‪-‮⁦-⁩]', '', 'g')) <> ''
  AND NOT EXISTS (
    SELECT 1 FROM clients o
    WHERE o.workspace_id = c.workspace_id AND o.id <> c.id
      AND lower(o.name) = lower(btrim(regexp_replace(c.name, '[‪-‮⁦-⁩]', '', 'g')))
  );

UPDATE projects p
SET name = btrim(regexp_replace(p.name, '[‪-‮⁦-⁩]', '', 'g'))
WHERE p.name ~ '[‪-‮⁦-⁩]'
  AND btrim(regexp_replace(p.name, '[‪-‮⁦-⁩]', '', 'g')) <> ''
  AND NOT EXISTS (
    SELECT 1 FROM projects o
    WHERE o.workspace_id = p.workspace_id AND o.id <> p.id
      AND o.client_id IS NOT DISTINCT FROM p.client_id
      AND lower(o.name) = lower(btrim(regexp_replace(p.name, '[‪-‮⁦-⁩]', '', 'g')))
  );

UPDATE tags t
SET name = btrim(regexp_replace(t.name, '[‪-‮⁦-⁩]', '', 'g'))
WHERE t.name ~ '[‪-‮⁦-⁩]'
  AND btrim(regexp_replace(t.name, '[‪-‮⁦-⁩]', '', 'g')) <> ''
  AND NOT EXISTS (
    SELECT 1 FROM tags o
    WHERE o.workspace_id = t.workspace_id AND o.id <> t.id
      AND lower(o.name) = lower(btrim(regexp_replace(t.name, '[‪-‮⁦-⁩]', '', 'g')))
  );
