-- CreateTable
CREATE TABLE "_DailyUpdateIssues" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_DailyUpdateIssues_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE INDEX "_DailyUpdateIssues_B_index" ON "_DailyUpdateIssues"("B");

-- AddForeignKey
ALTER TABLE "_DailyUpdateIssues" ADD CONSTRAINT "_DailyUpdateIssues_A_fkey" FOREIGN KEY ("A") REFERENCES "DailyUpdate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_DailyUpdateIssues" ADD CONSTRAINT "_DailyUpdateIssues_B_fkey" FOREIGN KEY ("B") REFERENCES "Issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;
