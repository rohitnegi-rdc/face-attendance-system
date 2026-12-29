-- Pump screens open in English by default (user decision 2026-12-29). Every Area opens in English;
-- an admin ticks an Area at /admin/settings for Hindi. A phone where someone tapped EN or हिंदी
-- keeps that choice (pump-lang in localStorage, src/lib/pumpLang.svelte.ts).
ALTER TABLE areas ALTER COLUMN pump_english SET DEFAULT true;
UPDATE areas SET pump_english = true WHERE NOT pump_english;
