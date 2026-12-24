import { SINGLE_ADMIN_EMAIL } from "../src/auth-policy.js";
import { PrismaPersistence } from "../src/persistence.js";

const persistence = new PrismaPersistence();
try {
  const state = await persistence.db.storeOwnership.findUniqueOrThrow({ where: { id: 1 } });
  const email = state.email ?? SINGLE_ADMIN_EMAIL;
  console.log(email ? `Sign in with Google as ${email} at /login. Change ownership in Admin → Settings → Admin email.`
    : "Configure STORE_ADMIN_EMAIL to designate the first Google administrator.");
} finally {
  await persistence.disconnect();
}
