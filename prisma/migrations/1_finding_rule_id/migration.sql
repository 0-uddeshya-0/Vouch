-- Stable rule id on stored findings (nullable: older rows have none).
ALTER TABLE "Finding" ADD COLUMN "ruleId" TEXT;
