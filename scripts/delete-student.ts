/**
 * Permanently deletes one person's Sprout Learn data, for the deletion requests
 * the privacy policy promises to honor. Without --yes it only shows what it
 * would delete.
 *
 *   DATABASE_URL=postgres://... npm run delete-student -- someone@example.com
 *   DATABASE_URL=postgres://... npm run delete-student -- someone@example.com --yes
 *
 * Check the request came from that address before running it with --yes.
 */
import { neonDb } from '../src/db/client.ts';
import { deleteStudent, findStudentsByEmail } from '../src/db/students.ts';

const args = process.argv.slice(2);
const email = args.find((a) => !a.startsWith('--'));
const confirmed = args.includes('--yes');
const url = process.env.DATABASE_URL;
if (!url || !email) {
  console.error('Usage: DATABASE_URL=... npm run delete-student -- <email> [--yes]');
  process.exit(1);
}

const db = neonDb(url);
try {
  const students = await findStudentsByEmail(db, email);
  if (!students.length) console.log('No account uses that email address.');
  for (const s of students) {
    console.log(`${s.email} (${s.id}): ${s.courses} courses, ${s.attempts} graded answers`);
    if (confirmed) await deleteStudent(db, s.id);
  }
  if (students.length) console.log(confirmed ? 'Deleted.' : 'Nothing deleted. Run again with --yes to delete.');
} finally {
  await db.close();
}
