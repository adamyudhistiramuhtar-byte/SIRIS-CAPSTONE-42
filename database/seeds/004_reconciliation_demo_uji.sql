-- Periode sintetis untuk fixture stock.team-uji.json dan count.team-uji.json.
INSERT INTO cutoff_contexts (id, warehouse_id, cutoff_date, cutoff_time, mode, status)
SELECT '40000000-0000-4000-8000-000000000001', id, DATE '2026-12-12', TIME '14:00:00', 'UJI', 'SIMULATED'
FROM warehouses
WHERE code = 'WH-01'
ON CONFLICT (id) DO NOTHING;
