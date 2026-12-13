
const express = require("express");
const Stripe = require("stripe");
const { ObjectId } = require("mongodb");
require("dotenv").config();

const { getDB } = require("../config/db");

const router = express.Router();
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

const CLIENT_URL =
  process.env.CLIENT_URL || "http://localhost:3000";

let JWKS = null;

// VERIFY JWT AND LOAD USER
async function verifyUser(req, res, next) {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        message: "Authentication required",
      });
    }

    const token = authHeader.split(" ")[1];

    const { jwtVerify, createRemoteJWKSet } = await import("jose");

    if (!JWKS) {
      JWKS = createRemoteJWKSet(
        new URL(`${CLIENT_URL}/api/auth/jwks`)
      );
    }

    const { payload } = await jwtVerify(token, JWKS, {
      issuer: CLIENT_URL,
      audience: CLIENT_URL,
    });

    if (!payload.sub) {
      return res.status(401).json({
        message: "Invalid token",
      });
    }

    const db = getDB();
    const conditions = [{ id: payload.sub }];

    if (ObjectId.isValid(payload.sub)) {
      conditions.push({
        _id: new ObjectId(payload.sub),
      });
    }

    const user = await db.collection("user").findOne({
      $or: conditions,
      isBlocked: { $ne: true },
    });

    if (!user) {
      return res.status(403).json({
        message: "User not found or blocked",
      });
    }

    req.user = user;
    next();
  } catch (error) {
    console.error("PAYMENT AUTH ERROR:", error.message);

    return res.status(401).json({
      message: "Authentication failed",
    });
  }
}

// ADMIN ONLY
async function verifyAdmin(req, res, next) {
  const previousNext = next;

  verifyUser(req, res, () => {
    if (req.user.role !== "admin") {
      return res.status(403).json({
        message: "Admin access denied",
      });
    }

    req.admin = req.user;
    previousNext();
  });
}

// VENDOR ONLY
function verifyVendor(req, res, next) {
  verifyUser(req, res, () => {
    if (req.user.role !== "vendor") {
      return res.status(403).json({
        message: "Vendor access only",
      });
    }

    next();
  });
}

// GET ALL TRANSACTIONS - ADMIN ONLY
router.get("/transactions", verifyAdmin, async (req, res) => {
  try {
    const db = getDB();

    const transactions = await db.collection("transactions")
      .find({})
      .sort({ createdAt: -1 })
      .toArray();

    return res.json(transactions);
  } catch (error) {
    console.error("Load Transactions Error:", error);

    return res.status(500).json({
      message: "Unable to load transactions",
    });
  }
});

// CREATE STRIPE CHECKOUT SESSION - VENDOR ONLY
router.post(
  "/create-checkout-session",
  verifyVendor,
  async (req, res) => {
    try {
      // Never trust vendorEmail from the request body
      const vendorEmail = req.user.email;

      if (!vendorEmail) {
        return res.status(400).json({
          message: "Vendor email is missing",
        });
      }

      if (req.user.subscriptionPlan === "premium") {
        return res.status(400).json({
          message: "You already have a Premium subscription",
        });
      }

      const session = await stripe.checkout.sessions.create({
        mode: "subscription",

        payment_method_types: ["card"],

        line_items: [
          {
            price_data: {
              currency: "bdt",
              product_data: {
                name: "PizzaHub Premium Vendor Subscription",
              },
              unit_amount: 100000,
              recurring: {
                interval: "month",
              },
            },
            quantity: 1,
          },
        ],

        customer_email: vendorEmail,

        metadata: {
          vendorEmail,
        },

        subscription_data: {
          metadata: {
            vendorEmail,
          },
        },

        success_url:
          `${CLIENT_URL}/vendor/subscription/success?session_id={CHECKOUT_SESSION_ID}`,

        cancel_url:
          `${CLIENT_URL}/vendor/subscription/cancel`,
      });

      const db = getDB();

      await db.collection("transactions").updateOne(
        { stripeSessionId: session.id },
        {
          $set: {
            stripeSessionId: session.id,
            vendorEmail,
            plan: "Premium",
            amount: 1000,
            currency: "BDT",
            status: "pending",
            createdAt: new Date(),
          },
        },
        { upsert: true }
      );

      return res.json({
        url: session.url,
      });
    } catch (error) {
      console.error("Stripe Checkout Error:", error.message);

      return res.status(500).json({
        message: "Unable to create checkout session",
      });
    }
  }
);

// UPDATE VENDOR SUBSCRIPTION
async function updateVendorSubscription(subscription) {
  const vendorEmail = subscription.metadata?.vendorEmail;

  if (!vendorEmail) {
    console.error("Vendor email missing from subscription metadata");
    return;
  }

  const db = getDB();

  const isActive =
    subscription.status === "active" ||
    subscription.status === "trialing";

  await db.collection("user").updateOne(
    {
      email: vendorEmail,
      role: "vendor",
    },
    {
      $set: {
        subscriptionPlan: isActive ? "premium" : "free",
        subscriptionStatus: subscription.status,
        subscriptionId: subscription.id,
        subscriptionExpiresAt: subscription.current_period_end
          ? new Date(subscription.current_period_end * 1000)
          : null,
      },
    }
  );

  console.log(
    `Vendor subscription updated: ${vendorEmail} - ${subscription.status}`
  );
}

// STRIPE WEBHOOK
router.post("/webhook", async (req, res) => {
  const signature = req.headers["stripe-signature"];

  let event;

  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      signature,
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (error) {
    console.error("Webhook Signature Error:", error.message);

    return res.status(400).send("Webhook signature verification failed");
  }

  try {
    const db = getDB();

    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object;

        if (session.mode === "subscription" && session.subscription) {
          const subscriptionId =
            typeof session.subscription === "string"
              ? session.subscription
              : session.subscription.id;

          const subscription =
            await stripe.subscriptions.retrieve(subscriptionId);

          await updateVendorSubscription(subscription);

          await db.collection("transactions").updateOne(
            { stripeSessionId: session.id },
            {
              $set: {
                status: "success",
                stripeSubscriptionId: subscriptionId,
                updatedAt: new Date(),
              },
            }
          );
        }

        break;
      }

      case "customer.subscription.updated":
      case "customer.subscription.deleted": {
        const subscription = event.data.object;

        await updateVendorSubscription(subscription);
        break;
      }

      default:
        console.log(`Unhandled Stripe event: ${event.type}`);
    }

    return res.json({ received: true });
  } catch (error) {
    console.error("Webhook Processing Error:", error.message);

    return res.status(500).json({
      message: "Webhook processing failed",
    });
  }
});

module.exports = router;
