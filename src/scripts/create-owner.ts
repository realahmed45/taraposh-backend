/**
 * Creates the owner account. There is no default password and no public sign-up.
 *   npm run create-owner -- --email you@example.com --name "Your Name"
 * You'll be asked for a password (hidden). Two-factor setup happens on first sign-in.
 */
import readline from "node:readline";
import { connectDb, disconnectDb } from "../db/connect.js";
import { AdminUser } from "../models/index.js";
import { checkPasswordStrength, createAdmin } from "../services/auth.js";
import { Settings } from "../models/index.js";
import { getSettings, invalidateSettings } from "../services/settings.js";

function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

function ask(q: string, hidden = false): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  return new Promise((resolve) => {
    if (hidden) {
      const out = rl as unknown as { _writeToOutput: (s: string) => void };
      out._writeToOutput = (s: string) => {
        if (s.includes(q)) process.stdout.write(s);
      };
    }
    rl.question(q, (a) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(a.trim());
    });
  });
}

const email = arg("email") ?? (await ask("Owner email: "));
const name = arg("name") ?? (await ask("Your name: "));
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error("That email doesn't look right.");
  process.exit(1);
}
// OWNER_PASSWORD is only for non-interactive shells; it is never stored or logged.
let password = process.env.OWNER_PASSWORD ?? "";
if (!password) {
  password = await ask("Password (12+ characters, hidden): ", true);
  const again = await ask("Repeat password: ", true);
  if (password !== again) {
    console.error("Passwords don't match.");
    process.exit(1);
  }
}
const weak = checkPasswordStrength(password);
if (weak) {
  console.error(weak);
  process.exit(1);
}

await connectDb();
if (await AdminUser.exists({ role: "owner" })) {
  console.error("An owner already exists. Add staff from Admin → Settings → Team.");
  await disconnectDb();
  process.exit(1);
}
await createAdmin(email, name, password, "owner");
// The owner gets every alert by email from the start.
await getSettings();
await Settings.updateOne({ key: "main" }, { $addToSet: { "alerts.emails": email.toLowerCase() } });
invalidateSettings();
console.log(`\nOwner created: ${email}\nSign in at /admin. You'll set up two-factor sign-in on first login.`);
await disconnectDb();
