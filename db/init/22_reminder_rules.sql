-- Auxiliary material reminders (Assignment #5, step 7): "You are buying rebar. Did you also need tie wire?"
-- The proposal's "Smart auxiliary material reminders" and "cross-trade complementary material prompts".
-- In the MVP the rules are written by hand (below); the full version would let an AI suggest them.
-- A rule says: when a product whose name matches trigger_pattern (optionally only in one category) is in the
-- cart or being looked at, suggest the products whose name matches suggest_pattern (optionally in one category).
-- Patterns use SQL LIKE: % = any text. Upper/lower case does not matter (the table's collation).
--   reason: the sentence the Contractor sees, explaining why
USE projectflow;
SET NAMES 'utf8mb4';

CREATE TABLE IF NOT EXISTS ReminderRules (
  rule_id             INT AUTO_INCREMENT PRIMARY KEY,
  trigger_pattern     VARCHAR(100) NOT NULL,
  trigger_category_id INT NULL,
  suggest_pattern     VARCHAR(100) NOT NULL,
  suggest_category_id INT NULL,
  reason              VARCHAR(255) NOT NULL,
  is_active           BOOLEAN NOT NULL DEFAULT TRUE,
  CONSTRAINT fk_rules_trigger_category FOREIGN KEY (trigger_category_id) REFERENCES Categories (category_id) ON DELETE SET NULL,
  CONSTRAINT fk_rules_suggest_category FOREIGN KEY (suggest_category_id) REFERENCES Categories (category_id) ON DELETE SET NULL
);

-- The demo rules. The categories are looked up by name (NULL = any category).
INSERT INTO ReminderRules (trigger_pattern, trigger_category_id, suggest_pattern, suggest_category_id, reason)
SELECT r.trigger_pattern, tc.category_id, r.suggest_pattern, sc.category_id, r.reason
  FROM (
    SELECT '%concrete%' AS trigger_pattern, 'Concrete & Cement' AS trigger_category,
           '%formwork%' AS suggest_pattern, 'Formwork & Timber' AS suggest_category,
           'Concrete is poured into formwork. Do you have enough formwork for this pour?' AS reason
    UNION ALL SELECT '%concrete%', 'Concrete & Cement', '%Rebar%SD%', 'Steel & Metal',
           'Structural concrete is usually reinforced. Is the rebar ordered too?'
    UNION ALL SELECT '%concrete%', 'Concrete & Cement', '%Waterstop%', 'Pipes & Drainage',
           'Joints in concrete walls and basements need a waterstop, so water can''t get through.'
    UNION ALL SELECT '%Rebar%SD%', 'Steel & Metal', '%Iron wire%', 'Steel & Metal',
           'Rebar is tied together with binding wire before the concrete is poured.'
    UNION ALL SELECT '%Rebar%SD%', 'Steel & Metal', '%Rebar Connector%', 'Steel & Metal',
           'Long bars are joined with rebar couplers (connectors).'
    UNION ALL SELECT '%', 'Formwork & Timber', '%Iron nails%', 'Steel & Metal',
           'Formwork boards and plywood are fixed with nails.'
    UNION ALL SELECT '%asphalt concrete%', 'Asphalt & Paving', '%Asphalt adhesive%', 'Asphalt & Paving',
           'Spray a tack coat (asphalt adhesive) before laying the new asphalt layer.'
    UNION ALL SELECT '%asphalt concrete%', 'Asphalt & Paving', '%Road roller%', 'Machines',
           'Fresh asphalt has to be compacted: rent a road roller with its operator.'
    UNION ALL SELECT '%marking%', 'Asphalt & Paving', '%Glass Beads%', 'Asphalt & Paving',
           'Glass beads are spread on fresh road marking so it reflects at night.'
    UNION ALL SELECT '%pipe%', 'Pipes & Drainage', '%Underground distribution pipelines - Backfill%', 'Aggregates & Soil',
           'Pipes are bedded and backfilled with sand or graded material.'
    UNION ALL SELECT '%Permeable materials%', 'Aggregates & Soil', '%Geotextile%', 'Aggregates & Soil',
           'Wrap drainage gravel in geotextile, so the soil doesn''t clog it.'
    UNION ALL SELECT '%Grass%', 'Landscaping', '%Fertilizer%', 'Landscaping',
           'New grass takes root faster with fertilizer.'
    UNION ALL SELECT '%Structural steel%', 'Steel & Metal', '%Welding%', 'Safety & Site Equipment',
           'Steel work means welding: welding masks, jackets and gloves for the crew.'
    UNION ALL SELECT '%Beam%', 'Steel & Metal', '%Working at Heights%', 'Safety & Site Equipment',
           'Putting up steel beams is work at height: safety harnesses and nets.'
    UNION ALL SELECT '%Crawler type%', 'Machines', '%lowboard%', 'Machines',
           'Crawler machines can''t drive on the road: they come on a lowboard trailer.'
    UNION ALL SELECT '%Wall tiles%', 'Others', '%Adhesive%', 'Others',
           'Tiles need adhesive to fix them to the wall.'
    UNION ALL SELECT '%Wall tiles%', 'Others', '%Sealant%', 'Others',
           'Seal the tile joints in wet rooms with sealant.'
    UNION ALL SELECT '%Traffic Cone%', 'Safety & Site Equipment', '%warning tape%', 'Safety & Site Equipment',
           'Close off the work zone completely: warning tape between the cones.'
    UNION ALL SELECT '%Ground Rod%', 'Steel & Metal', '%Grounding conductor%', 'Steel & Metal',
           'A ground rod only works once a grounding conductor connects it to the system.'
    UNION ALL SELECT '%Grounding conductor%', 'Steel & Metal', '%Ground Rod%', 'Steel & Metal',
           'The grounding conductor needs a ground rod driven into the soil.'
    UNION ALL SELECT '%Portland Cement%', 'Concrete & Cement', '%Fine aggregate%', 'Aggregates & Soil',
           'Bagged cement is mixed with sand on site to make mortar.'
    UNION ALL SELECT '%- Bolt -%', 'Steel & Metal', '%Nuts%', 'Steel & Metal',
           'Structural bolts are tightened with matching nuts.'
    UNION ALL SELECT '%Nuts%', 'Steel & Metal', '%- Bolt -%', 'Steel & Metal',
           'Nuts are fitted on matching structural bolts.'
    UNION ALL SELECT '%Protective Equipment - Head%', NULL, '%Reflective Vest%', NULL,
           'Site safety gear comes as a set: a reflective vest with the helmet.'
    UNION ALL SELECT '%Protective Equipment - Head%', NULL, '%Protective Equipment - Foot%', NULL,
           'Site safety gear comes as a set: safety shoes with the helmet.'
    UNION ALL SELECT '%scissor lift%', NULL, '%Working at Heights%', NULL,
           'Work on a lift platform needs fall protection.'
  ) AS r
  LEFT JOIN Categories tc ON tc.category_name = r.trigger_category
  LEFT JOIN Categories sc ON sc.category_name = r.suggest_category
 WHERE NOT EXISTS (SELECT 1 FROM ReminderRules); -- only once (safe to run again)
