-- Up Migration
-- Seed data of blueprint A-7 and §5.6 contract 4: Tenant A owns plant P-A,
-- Tenant B owns plant P-B. POST /_test/reset runs this section again.

INSERT INTO tenants (tenant_id, name) VALUES
  ('tenant-a', 'Tenant A'),
  ('tenant-b', 'Tenant B');

INSERT INTO plants (tenant_id, plant_id, name) VALUES
  ('tenant-a', 'P-A', 'Plant A'),
  ('tenant-b', 'P-B', 'Plant B');

-- Down Migration

DELETE FROM plants WHERE (tenant_id, plant_id) IN (('tenant-a', 'P-A'), ('tenant-b', 'P-B'));
DELETE FROM tenants WHERE tenant_id IN ('tenant-a', 'tenant-b');
