INSERT INTO "FieldDefinition" (
  "id", "tenantId", "objectId", "name", "label", "fieldType", "description", "helpText",
  "required", "unique", "searchable", "sortable", "filterable", "visible", "editable",
  "isActive", "isSystemField", "isCustomField", "isStandardField", "displayOrder",
  "precision", "scale", "createdBy", "createdAt", "updatedAt"
)
SELECT
  md5(random()::TEXT || clock_timestamp()::TEXT),
  object."tenantId",
  object."id",
  field.name,
  field.label,
  'currency',
  'Currency(18, 2)',
  field.help_text,
  FALSE,
  FALSE,
  TRUE,
  TRUE,
  field.filterable,
  TRUE,
  field.editable,
  TRUE,
  FALSE,
  field.is_custom_field,
  NOT field.is_custom_field,
  COALESCE((
    SELECT MAX(existing."displayOrder") + 1
    FROM "FieldDefinition" existing
    WHERE existing."objectId" = object."id"
  ), 0),
  18,
  2,
  object."createdBy",
  now(),
  now()
FROM "ObjectDefinition" object
JOIN (
  VALUES
    ('Unit', 'Corpus_Fund_Amount__c', 'Corpus Fund Amount', TRUE, TRUE, FALSE,
     'Salesforce type: Currency(18, 2).'),
    ('Quotation', 'corpusFundAmount', 'Corpus Fund Amount', FALSE, FALSE, TRUE,
     'Copied from the selected Unit when the quotation is created.')
) AS field(object_name, name, label, is_custom_field, editable, filterable, help_text)
  ON object."name" = field.object_name
ON CONFLICT ("objectId", "name") DO NOTHING;

WITH target_fields(object_name, field_name, section_name) AS (
  VALUES
    ('Unit', 'Corpus_Fund_Amount__c', 'Pricing'),
    ('Quotation', 'corpusFundAmount', 'Pricing')
)
UPDATE "PageLayout" layout
SET "sections" = CASE
  WHEN EXISTS (
    SELECT 1
    FROM jsonb_array_elements(layout."sections") AS existing(section)
    WHERE section->>'name' = target_fields.section_name
  ) THEN (
    SELECT jsonb_agg(
      CASE
        WHEN section->>'name' = target_fields.section_name
          AND NOT coalesce(section->'fields', '[]'::JSONB) @> jsonb_build_array(target_fields.field_name)
        THEN jsonb_set(
          section,
          '{fields}',
          coalesce(section->'fields', '[]'::JSONB) || jsonb_build_array(target_fields.field_name),
          TRUE
        )
        ELSE section
      END
      ORDER BY section_order
    )
    FROM jsonb_array_elements(layout."sections") WITH ORDINALITY AS current(section, section_order)
  )
  ELSE layout."sections" || jsonb_build_array(jsonb_build_object(
    'name', target_fields.section_name,
    'fields', jsonb_build_array(target_fields.field_name)
  ))
END,
"updatedAt" = now()
FROM "ObjectDefinition" object
JOIN target_fields ON target_fields.object_name = object."name"
WHERE object."id" = layout."objectId"
  AND layout."isDefault" = TRUE
  AND jsonb_typeof(layout."sections") = 'array'
  AND (
    NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(layout."sections") AS existing(section)
      WHERE section->>'name' = target_fields.section_name
    )
    OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements(layout."sections") AS existing(section)
      WHERE section->>'name' = target_fields.section_name
        AND NOT coalesce(section->'fields', '[]'::JSONB) @> jsonb_build_array(target_fields.field_name)
    )
  );
