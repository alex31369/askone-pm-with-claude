import "dotenv/config";
const required = ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "SUPABASE_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "CLERK_SECRET_KEY", "PARTICIPANT_COOKIE_SECRET", "API_TOKEN_PEPPER"];
const missing = required.filter(key => !process.env[key]);
if (missing.length) throw new Error(`Missing test configuration: ${missing.join(", ")}`);
if (!process.env.CLERK_SECRET_KEY.startsWith("sk_test_") || !process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY.startsWith("pk_test_")) throw new Error("Tests require Clerk test-instance keys.");
console.log("Development test configuration verified (values withheld).");
