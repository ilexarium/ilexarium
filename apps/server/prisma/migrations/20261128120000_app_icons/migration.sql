-- CreateTable
CREATE TABLE "AppIcon" (
    "name" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,
    "type" TEXT NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AppIcon_pkey" PRIMARY KEY ("name")
);
