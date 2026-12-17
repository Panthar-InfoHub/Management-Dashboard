-- AlterEnum
ALTER TYPE "TaskStatus" ADD VALUE 'ON_HOLD';

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "holdReason" TEXT,
ADD COLUMN     "heldAt" TIMESTAMP(3),
ADD COLUMN     "statusBeforeHold" "TaskStatus";
