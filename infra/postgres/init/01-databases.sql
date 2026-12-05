-- One database per service. Service boundaries are enforced at the storage
-- layer: application-service reads/writes only pariksha_application, and so on.
-- No service may query another service's database directly; cross-service reads
-- go through versioned events or API calls.
--
-- This script runs once, on first initialization of an empty data volume.
-- Production uses separate roles/credentials per database; the local setup uses
-- a single development user for convenience.

CREATE DATABASE pariksha_application;
CREATE DATABASE pariksha_examination;
CREATE DATABASE pariksha_evaluation;
CREATE DATABASE pariksha_notification;
