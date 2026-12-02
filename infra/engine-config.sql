-- Hyperswitch v1.131 requires an explicit callback policy before HTTP startup.
INSERT INTO configs (key, config) VALUES ('payment_callback', '{"mode":"enforced"}')
ON CONFLICT (key) DO NOTHING;
