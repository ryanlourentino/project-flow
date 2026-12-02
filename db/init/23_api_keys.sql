-- Stock API keys: a Supplier or Rental partner gets one key to read and update their own
-- listings (stock and price) from their own system (routes/api.js).
-- Only a SHA-256 hash of the key is saved, like passwords: the key itself is shown once, when it is created.
USE projectflow;

CREATE TABLE SellerApiKeys (
    user_id      INT         NOT NULL PRIMARY KEY,   -- one key per seller; a new key replaces the old one
    key_hash     CHAR(64)    NOT NULL UNIQUE,        -- SHA-256 of the key (hex)
    key_prefix   VARCHAR(12) NOT NULL,               -- first characters, so the seller can recognise the key
    created_at   DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_used_at DATETIME    NULL,
    CONSTRAINT fk_api_keys_user FOREIGN KEY (user_id) REFERENCES Users (user_id) ON DELETE CASCADE
);
