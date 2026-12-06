-- Old payout settings could still carry BANK or the empty placeholder left by
-- the provider removal. Replace those legacy markers with Rocket and Upay while
-- keeping any providers the admin had explicitly enabled.
UPDATE "SystemSetting"
SET value = (
  SELECT COALESCE(jsonb_agg(DISTINCT method ORDER BY method), '[]'::jsonb)
  FROM jsonb_array_elements_text(value || '["ROCKET", "UPAY"]'::jsonb) AS method
  WHERE method IN ('BKASH', 'NAGAD', 'ROCKET', 'UPAY')
)
WHERE key = 'payout.methods'
  AND jsonb_typeof(value) = 'array'
  AND (value @> '["BANK"]'::jsonb OR value @> '[""]'::jsonb);
