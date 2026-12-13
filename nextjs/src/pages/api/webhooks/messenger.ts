import type { NextApiRequest, NextApiResponse } from "next";
import { createHmac, timingSafeEqual } from "node:crypto";

export const config = {
  api: {
    bodyParser: false,
  },
};

const readRawBody = async (req: NextApiRequest): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
};

function hasValidSignature(rawBody: Buffer, signature: string | undefined, appSecret: string) {
  if (!signature?.startsWith("sha256=")) return false;

  const expected = Buffer.from(
    "sha256=" + createHmac("sha256", appSecret).update(rawBody).digest("hex"),
  );
  const received = Buffer.from(signature);

  return expected.length === received.length && timingSafeEqual(expected, received);
}

export default async function messengerWebhook(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (req.method === "GET") {
    const mode = req.query["hub.mode"];
    const token = req.query["hub.verify_token"];
    const challenge = req.query["hub.challenge"];
    const verifyToken = process.env.META_WEBHOOK_VERIFY_TOKEN;

    if (!verifyToken) {
      return res.status(503).send("Webhook verification is not configured");
    }

    if (mode === "subscribe" && token === verifyToken && typeof challenge === "string") {
      return res.status(200).send(challenge);
    }

    return res.status(403).send("Webhook verification failed");
  }

  if (req.method === "POST") {
    const appSecret = process.env.META_APP_SECRET;
    if (!appSecret) {
      return res.status(503).json({ error: "Webhook signature verification is not configured" });
    }

    const rawBody = await readRawBody(req);
    const signature = req.headers["x-hub-signature-256"];

    if (!hasValidSignature(rawBody, Array.isArray(signature) ? signature[0] : signature, appSecret)) {
      return res.status(403).json({ error: "Invalid webhook signature" });
    }

    let payload: { object?: string; entry?: unknown[] };
    try {
      payload = JSON.parse(rawBody.toString("utf8"));
    } catch {
      return res.status(400).json({ error: "Invalid JSON payload" });
    }

    if (payload.object !== "page") {
      return res.status(404).json({ error: "Unsupported webhook object" });
    }

    // Acknowledge valid Page/Messenger events. Message processing and forwarding
    // into the Weshbien2 inbox can be added without exposing message contents here.
    return res.status(200).json({ received: true });
  }

  res.setHeader("Allow", "GET, POST");
  return res.status(405).json({ error: "Method not allowed" });
}
