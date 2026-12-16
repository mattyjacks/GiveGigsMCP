import { createHash, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { generateAgentKeyPair } from "./identity/verify.js";

const destination = process.argv[2];
if (!destination || !isAbsolute(destination)) {
  console.error("Supply an absolute path to a new .env file in the connector host’s private secret directory.");
  process.exit(1);
}

const { keyId, publicKeySpki, privateKeyPkcs8 } = generateAgentKeyPair();
const mailToken = `ggmail_${randomBytes(32).toString("base64url")}`;
const ingressToken = randomBytes(32).toString("base64url");
const secret = [
  `GIVEGIGS_VALLEY_MAIL_TOKEN=${mailToken}`,
  `GIVEGIGS_VALLEY_MAIL_KEY_ID=${keyId}`,
  `GIVEGIGS_VALLEY_MAIL_PRIVATE_KEY_PKCS8=${privateKeyPkcs8}`,
  `GIVEGIGS_VALLEY_MCP_BEARER=${ingressToken}`,
].join("\n");
try {
  writeFileSync(destination, `${secret}\n`, { mode: 0o600, flag: "wx" });
} catch (error) {
  console.error("Could not create a new Valley mail secret file.", (error as NodeJS.ErrnoException).code ?? "");
  process.exit(1);
}

console.log(JSON.stringify({
  agentId: "valley",
  keyId,
  publicKeySpki,
  tokenSha256: createHash("sha256").update(mailToken).digest("hex"),
}, null, 2));
