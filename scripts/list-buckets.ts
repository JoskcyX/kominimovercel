import { existsSync } from "node:fs";
import { AwsClient } from "aws4fetch";

for (const f of [".env.local", ".env"]) if (existsSync(f)) process.loadEnvFile(f);
const e = process.env;
const aws = new AwsClient({
  accessKeyId: e.AWS_ACCESS_KEY_ID!,
  secretAccessKey: e.AWS_SECRET_ACCESS_KEY!,
  region: e.AWS_REGION,
  service: "s3",
});
const res = await aws.fetch(e.AWS_ENDPOINT_URL_S3!.replace(/\/+$/, "") + "/");
console.log("Status:", res.status);
console.log(await res.text());
console.log("STORAGE_BUCKET =", JSON.stringify(e.STORAGE_BUCKET));
console.log("AWS_REGION =", JSON.stringify(e.AWS_REGION));
