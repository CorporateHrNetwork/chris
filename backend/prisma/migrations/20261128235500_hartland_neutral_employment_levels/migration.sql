-- Keep the existing level keys and references. Rename only inherited labels
-- that still match the Hartland bootstrap exactly.
UPDATE "organization_employment_levels" AS level
SET "name" = 'Level ' || level."levelNumber", "updatedAt" = CURRENT_TIMESTAMP
FROM "organizations" AS tenant,
  (VALUES
    (101, 'L101', 'Entry / Support / Junior Officer', 2001),
    (102, 'L102', 'Team Leader', 2002),
    (103, 'L103', 'Supervisors / Officers / Executive Assistant / Executive Secretary', 2003),
    (104, 'L104', 'Assistant Manager', 2004),
    (105, 'L105', 'Junior Manager / Manager', 2005),
    (106, 'L106', 'Head / Senior Management', 2006),
    (107, 'L107', 'Executive Management', 2007),
    (201, 'L201', 'Operations Support / Junior', 1),
    (202, 'L202', 'Branch Junior Officers and Team Leadership', 2),
    (203, 'L203', 'Senior Officers and Branch Supervisors', 3),
    (204, 'L204', 'Assistant Branch Management', 4),
    (205, 'L205', 'Branch Management', 5),
    (206, 'L206', 'Senior Management', 6),
    (207, 'L207', 'General Management', 7),
    (900, 'L900', 'Expert', 900)
  ) AS original(number, code, name, display_order)
WHERE current_database() = 'chris_hartland_db'
  AND tenant."slug" = 'hartland-nig-limited'
  AND level."organizationId" = tenant."id"
  AND level."levelNumber" = original.number
  AND level."code" = original.code
  AND level."name" = original.name
  AND level."displayOrder" = original.display_order
  AND level."description" IS NULL;
