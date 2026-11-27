-- CreateTable
CREATE TABLE "teacher_courses" (
    "teacher_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "teacher_courses_pkey" PRIMARY KEY ("teacher_id","course_id")
);

-- CreateTable
CREATE TABLE "teacher_subjects" (
    "teacher_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "teacher_subjects_pkey" PRIMARY KEY ("teacher_id","subject_id")
);

-- CreateIndex
CREATE INDEX "teacher_courses_course_id_idx" ON "teacher_courses"("course_id");

-- CreateIndex
CREATE INDEX "teacher_subjects_subject_id_idx" ON "teacher_subjects"("subject_id");

-- AddForeignKey
ALTER TABLE "teacher_courses" ADD CONSTRAINT "teacher_courses_teacher_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_courses" ADD CONSTRAINT "teacher_courses_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "org_units"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_subjects" ADD CONSTRAINT "teacher_subjects_teacher_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_subjects" ADD CONSTRAINT "teacher_subjects_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Backfill (raw SQL): existing teaching assignments stay valid under the new rule
-- "a section must be in one of the teacher's courses, the subject in their can-teach list".
-- section → year (parent) → course (parent of the year).
INSERT INTO "teacher_courses" ("teacher_id", "course_id")
SELECT DISTINCT ta."teacher_id", y."parent_id"
FROM "teaching_assignments" ta
JOIN "org_units" s ON s."id" = ta."section_id"
JOIN "org_units" y ON y."id" = s."parent_id"
WHERE y."parent_id" IS NOT NULL
ON CONFLICT DO NOTHING;

INSERT INTO "teacher_subjects" ("teacher_id", "subject_id")
SELECT DISTINCT ta."teacher_id", ta."subject_id"
FROM "teaching_assignments" ta
ON CONFLICT DO NOTHING;
