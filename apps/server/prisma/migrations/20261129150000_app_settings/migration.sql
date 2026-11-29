-- CreateTable
CREATE TABLE "AppSettings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "liveIntervalMs" INTEGER NOT NULL DEFAULT 2000,

    CONSTRAINT "AppSettings_pkey" PRIMARY KEY ("id")
);
