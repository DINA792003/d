CREATE OR REPLACE FUNCTION "crm_import_phone_digits"(VARIADIC input_values TEXT[])
RETURNS TEXT[]
LANGUAGE SQL IMMUTABLE PARALLEL SAFE
AS $$
  SELECT coalesce(array_agg(DISTINCT digits), ARRAY[]::TEXT[])
  FROM (
    SELECT regexp_replace(value, '[^0-9]', '', 'g') AS digits
    FROM unnest(input_values) AS value
    WHERE value IS NOT NULL
  ) normalized
  WHERE length(digits) BETWEEN 7 AND 15
$$;

CREATE OR REPLACE FUNCTION "crm_import_email_values"(VARIADIC input_values TEXT[])
RETURNS TEXT[]
LANGUAGE SQL IMMUTABLE PARALLEL SAFE
AS $$
  SELECT coalesce(array_agg(DISTINCT email), ARRAY[]::TEXT[])
  FROM (
    SELECT lower(btrim(value)) AS email
    FROM unnest(input_values) AS value
    WHERE value IS NOT NULL
  ) normalized
  WHERE email <> ''
$$;

CREATE OR REPLACE FUNCTION "crm_import_custom_phone_digits"(input_fields JSONB)
RETURNS TEXT[]
LANGUAGE SQL IMMUTABLE PARALLEL SAFE
AS $$
  SELECT coalesce(array_agg(DISTINCT digits), ARRAY[]::TEXT[])
  FROM (
    SELECT regexp_replace(value #>> '{}', '[^0-9]', '', 'g') AS digits
    FROM jsonb_each(
      CASE WHEN jsonb_typeof(input_fields) = 'object' THEN input_fields ELSE '{}'::JSONB END
    )
  ) normalized
  WHERE length(digits) BETWEEN 7 AND 15
$$;

