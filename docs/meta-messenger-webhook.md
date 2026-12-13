# Meta Messenger webhook

The endpoint is `GET/POST /api/webhooks/messenger` in the Next.js app.

## Railway environment variables

Set these on the Railway service that runs the `nextjs` app:

- `META_WEBHOOK_VERIFY_TOKEN`: a long, random value you choose. Enter the exact same value in Meta's **Verify token** field.
- `META_APP_SECRET`: the App Secret from the Meta app's **App settings > Basic**. Keep it private; never put it in browser code or commit it to Git.

Do not use the Meta Page access token as either value.

## Meta callback configuration

After this branch has been reviewed and deployed, use:

`https://weshbien2-production.up.railway.app/api/webhooks/messenger`

In Meta Webhooks, choose the Page object and enter the callback URL and the matching verify token. Subscribe the Page to the required Messenger fields (for example `messages`, `messaging_postbacks`, `message_deliveries`, and `message_reads`).

## Current scope

- GET handles Meta's challenge verification.
- POST validates `X-Hub-Signature-256` using `META_APP_SECRET` and acknowledges valid Page events.
- It does **not yet** persist messages or forward them into the Weshbien2 inbox. That integration needs a separate, authenticated storage/processing step.

## Deployment

This change is on `feature/meta-messenger-webhook` only. It has not been merged into `main` or deployed to Railway.
