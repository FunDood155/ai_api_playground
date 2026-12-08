# Historical schema fixtures

These SQL snapshots are inputs to tests that check the additive rollout and
repair contracts of earlier schema versions. Use the root database_setup.sql
for a fresh project. The tests never apply these fixtures to a live database.

The owner-checked completion, WP-02 and WP-03 migration tests use the
original SQL snapshots from before the schema consolidation. The WP-04 fixture
is the original read-only temporary upload counts query.
