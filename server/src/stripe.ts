import Stripe from "stripe";
import type { CheckoutRequest, CompletedPayment, Payments } from "./app";
import { CURRENCY } from "./config";

/**
 * Stripe Checkout for credit packs and donations. Prices are set here (no products to create in the Stripe
 * dashboard). The account and what was bought travel in the session's metadata, and the webhook adds credits
 * only after Stripe confirms the payment and the signature checks out.
 */
export function stripePayments(secretKey: string, webhookSecret: string): Payments {
  const stripe = new Stripe(secretKey, { httpClient: Stripe.createFetchHttpClient() });
  const crypto = Stripe.createSubtleCryptoProvider();

  return {
    async createCheckout(req: CheckoutRequest, origin: string) {
      const session = await stripe.checkout.sessions.create({
        mode: "payment",
        line_items: [{
          quantity: 1,
          price_data: { currency: CURRENCY, unit_amount: req.amountCents, product_data: { name: req.name } },
        }],
        client_reference_id: req.accountId,
        metadata: { account_id: req.accountId, kind: req.kind, credits: String(req.credits), pack_id: req.packId ?? "" },
        success_url: `${origin}/thanks`,
        cancel_url: `${origin}/cancelled`,
        submit_type: req.kind === "donation" ? "donate" : "pay",
      });
      if (!session.url) throw new Error("Stripe didn't return a checkout URL");
      return session.url;
    },

    async parseWebhook(request: Request): Promise<CompletedPayment | null> {
      const signature = request.headers.get("Stripe-Signature");
      if (!signature) throw new Error("missing signature");
      const event = await stripe.webhooks.constructEventAsync(await request.text(), signature, webhookSecret, undefined, crypto);

      if (event.type !== "checkout.session.completed" && event.type !== "checkout.session.async_payment_succeeded") return null;
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.payment_status !== "paid") return null; // e.g. bank transfers still pending: wait for async_payment_succeeded

      const meta = session.metadata ?? {};
      const kind = meta.kind === "donation" ? "donation" : meta.kind === "credits" ? "credits" : null;
      if (!kind || !meta.account_id) return null;
      return {
        sessionId: session.id,
        accountId: meta.account_id,
        kind,
        credits: kind === "credits" ? Math.max(0, parseInt(meta.credits ?? "0", 10) || 0) : 0,
        amountCents: session.amount_total ?? 0,
      };
    },
  };
}
