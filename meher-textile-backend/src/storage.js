// storage.js — product image upload. The browser uploads straight to cloud storage (S3-compatible, e.g. Cloudflare R2)
// using a short-lived signed link from us, so image bytes never pass through our server (works on Vercel).
// Without credentials nothing is uploaded: staff paste an image URL instead. We never pretend an upload worked.
const crypto = require("crypto");
const { http } = require("./stockmath");
const TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };   // allowed file types only
const MAX_BYTES = 5 * 1024 * 1024;                                                  // 5 MB

function checkUpload(contentType, size) {
  if (!TYPES[contentType]) throw http(400, "Only JPG, PNG or WebP images are allowed");
  if (!Number.isInteger(size) || size < 1 || size > MAX_BYTES) throw http(400, "Image must be 5 MB or smaller");
  return TYPES[contentType];
}
const storageReady = () => process.env.STORAGE_MODE === "s3" &&
  ["S3_BUCKET", "S3_PUBLIC_URL", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"].every(k => process.env[k]);

async function signUpload(contentType, size, folder = "products") {
  const ext = checkUpload(contentType, size);
  const { S3Client, PutObjectCommand } = require("@aws-sdk/client-s3");              // loaded only when used
  const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
  const client = new S3Client({ region: process.env.S3_REGION || "auto", endpoint: process.env.S3_ENDPOINT || undefined,
    credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY } });
  const key = `${folder}/${crypto.randomUUID()}.${ext}`;                              // random name: no user-chosen file names
  const uploadUrl = await getSignedUrl(client, new PutObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key, ContentType: contentType, ContentLength: size }), { expiresIn: 300 });
  return { uploadUrl, publicUrl: `${process.env.S3_PUBLIC_URL.replace(/\/$/, "")}/${key}` };
}
// ----- Supplier invoices: a PRIVATE bucket (S3_PRIVATE_BUCKET). Files are never public: staff get a 5-minute signed link each time they open one. -----
const DOC_TYPES = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" };
const privateReady = () => ["S3_PRIVATE_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"].every(k => process.env[k]);
function checkDoc(contentType, size) {
  if (!DOC_TYPES[contentType]) throw http(400, "Only PDF, JPG or PNG files are allowed");
  if (!Number.isInteger(size) || size < 1 || size > 10 * 1024 * 1024) throw http(400, "File must be 10 MB or smaller");
  return DOC_TYPES[contentType];
}
function privateClient() {
  const { S3Client } = require("@aws-sdk/client-s3");
  return new S3Client({ region: process.env.S3_REGION || "auto", endpoint: process.env.S3_ENDPOINT || undefined, credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY } });
}
async function signPrivateUpload(contentType, size) {
  const ext = checkDoc(contentType, size), { PutObjectCommand } = require("@aws-sdk/client-s3"), { getSignedUrl } = require("@aws-sdk/s3-request-presigner"), key = `invoices/${crypto.randomUUID()}.${ext}`;
  return { key, uploadUrl: await getSignedUrl(privateClient(), new PutObjectCommand({ Bucket: process.env.S3_PRIVATE_BUCKET, Key: key, ContentType: contentType, ContentLength: size }), { expiresIn: 300 }) };
}
async function signPrivateDownload(key) {
  if (!/^invoices\/[0-9a-f-]{36}\.(pdf|jpg|png)$/.test(key)) throw http(400, "Invalid file");
  const { GetObjectCommand } = require("@aws-sdk/client-s3"), { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
  return getSignedUrl(privateClient(), new GetObjectCommand({ Bucket: process.env.S3_PRIVATE_BUCKET, Key: key }), { expiresIn: 300 });
}
module.exports = { checkUpload, storageReady, signUpload, checkDoc, privateReady, signPrivateUpload, signPrivateDownload };
