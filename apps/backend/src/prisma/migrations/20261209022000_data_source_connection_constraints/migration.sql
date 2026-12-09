ALTER TABLE "DataSource"
    ADD CONSTRAINT "DataSource_valid_port" CHECK ("port" BETWEEN 1 AND 65535),
    ADD CONSTRAINT "DataSource_has_encrypted_password" CHECK (length(btrim("encrypted_password")) > 0);
