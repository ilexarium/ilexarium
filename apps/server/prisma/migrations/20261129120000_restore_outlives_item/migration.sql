-- A restore's record outlives its item: it lists the folders it set aside, kept until
-- "Delete previous version" even after the item's backups are deleted.
ALTER TABLE "BackupRestore" DROP CONSTRAINT "BackupRestore_itemId_fkey";

ALTER TABLE "BackupRestore" ALTER COLUMN "itemId" DROP NOT NULL;

ALTER TABLE "BackupRestore" ADD CONSTRAINT "BackupRestore_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "BackupItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
