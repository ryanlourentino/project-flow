-- Forgot password: a user asks for help (PasswordRequests), the Admin resets the password to a temporary one
-- (routes/admin-users.js). The user must choose their own password at the next login, and the temporary
-- password stops working after 24 hours (temp_password_expires).
USE projectflow;

ALTER TABLE Users
    ADD COLUMN must_change_password  TINYINT(1) NOT NULL DEFAULT 0,
    ADD COLUMN temp_password_expires DATETIME   NULL;

CREATE TABLE PasswordRequests (
    request_id   INT AUTO_INCREMENT PRIMARY KEY,
    user_id      INT NOT NULL,
    status       ENUM('Open', 'Done', 'Dismissed') NOT NULL DEFAULT 'Open',
    requested_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    handled_at   DATETIME NULL,
    -- Only one open request per user: open_flag is 1 while the request is open and NULL after it is closed
    -- (NULLs never clash in a UNIQUE key).
    open_flag    TINYINT NULL DEFAULT 1,
    UNIQUE KEY uq_one_open_request (user_id, open_flag),
    CONSTRAINT fk_password_requests_user FOREIGN KEY (user_id) REFERENCES Users (user_id) ON DELETE CASCADE
);
