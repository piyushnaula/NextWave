-- AlterEnum
ALTER TYPE "ReportStatus" ADD VALUE 'KICKED';

-- AlterTable
ALTER TABLE "conversation_members" ADD COLUMN     "muted_by" UUID;

-- CreateIndex
CREATE INDEX "messages_media_id_idx" ON "messages"("media_id");
