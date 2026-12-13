-- CreateTable
CREATE TABLE "dashboard_layout" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "rows" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dashboard_layout_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "dashboard_layout_single_row" CHECK ("id" = 1)
);

-- Backfill: existing widgets in creation order, three per row, the last row padded with nulls.
INSERT INTO "dashboard_layout" ("id", "rows", "updatedAt")
SELECT 1, COALESCE(jsonb_agg(jsonb_build_array(g.ids[1], g.ids[2], g.ids[3]) ORDER BY g.n), '[]'::jsonb), CURRENT_TIMESTAMP
FROM (
    SELECT (w.rn - 1) / 3 AS n, array_agg(w.id::text ORDER BY w.rn) AS ids
    FROM (SELECT "id", row_number() OVER (ORDER BY "createdAt", "id") AS rn FROM "widgets") w
    GROUP BY (w.rn - 1) / 3
) g;
