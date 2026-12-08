CREATE INDEX service_certificates_service_history_idx
    ON service_certificates (service_id, observed_at DESC, id ASC);
