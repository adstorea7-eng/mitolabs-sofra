ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS telegram_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS telegram_chat_id TEXT NOT NULL DEFAULT '';

ALTER TABLE public.store_settings
  ALTER COLUMN whatsapp_number SET DEFAULT '218935806964';

UPDATE public.store_settings
SET whatsapp_number = '218935806964',
    updated_at = NOW()
WHERE id = 1;
