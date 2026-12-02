-- "Not set" is now distinct from an explicit GENERIC.
ALTER TABLE "Category" ALTER COLUMN "productKind" DROP DEFAULT;
ALTER TABLE "Category" ALTER COLUMN "productKind" DROP NOT NULL;

-- Every row that received GENERIC only from the old column default becomes
-- "not set". An admin can re-select Generic explicitly from the category dialog.
UPDATE "Category" SET "productKind" = NULL WHERE "productKind" = 'GENERIC';
