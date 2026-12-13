
const express = require("express");
const { ObjectId } = require("mongodb");
require("dotenv").config();

const { getDB } = require("../config/db");

const router = express.Router();

const CLIENT_URL =
  process.env.CLIENT_URL || "http://localhost:3000";

let JWKS = null;

// VERIFY VENDOR JWT
async function verifyVendor(req, res, next) {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        message: "Authentication required. Please login again.",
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

    const vendor = await db.collection("user").findOne({
      $or: conditions,
      role: "vendor",
      isBlocked: { $ne: true },
    });

    if (!vendor) {
      return res.status(403).json({
        message: "Vendor access denied",
      });
    }

    req.vendor = vendor;
    next();
  } catch (error) {
    console.error("Vendor authentication error:", error.message);

    return res.status(401).json({
      message: "Authentication failed",
    });
  }
}

// GET ALL PUBLIC MENU ITEMS
router.get("/", async (req, res) => {
  try {
    const db = getDB();

    const items = await db
      .collection("menuItems")
      .find({ status: { $ne: "Deleted" } })
      .sort({ createdAt: -1 })
      .toArray();

    res.json(items);
  } catch (error) {
    console.error("Load menu error:", error);

    res.status(500).json({
      message: "Failed to load menu items",
    });
  }
});

// GET ONLY LOGGED-IN VENDOR'S MENU ITEMS
router.get("/mine", verifyVendor, async (req, res) => {
  try {
    const db = getDB();

    const items = await db
      .collection("menuItems")
      .find({
        vendorEmail: req.vendor.email,
        status: { $ne: "Deleted" },
      })
      .sort({ createdAt: -1 })
      .toArray();

    res.json(items);
  } catch (error) {
    console.error("Vendor menu error:", error);

    res.status(500).json({
      message: "Unable to load your menu items",
    });
  }
});

// GET SINGLE MENU ITEM
router.get("/:id", async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).json({
        message: "Invalid menu item ID",
      });
    }

    const db = getDB();

    const item = await db.collection("menuItems").findOne({
      _id: new ObjectId(req.params.id),
      status: { $ne: "Deleted" },
    });

    if (!item) {
      return res.status(404).json({
        message: "Pizza not found",
      });
    }

    res.json(item);
  } catch (error) {
    console.error("Load pizza error:", error);

    res.status(500).json({
      message: "Failed to load pizza",
    });
  }
});

// ADD NEW MENU ITEM - VENDOR ONLY
router.post("/", verifyVendor, async (req, res) => {
  try {
    const { name, category, price, description, image } = req.body;

    if (!name || !category || !price || !description || !image) {
      return res.status(400).json({
        message: "All fields are required",
      });
    }

    if (
      Number(price) <= 0 ||
      !Number.isFinite(Number(price))
    ) {
      return res.status(400).json({
        message: "Please enter a valid price",
      });
    }

    const db = getDB();

    // FREE PLAN: MAXIMUM 3 ACTIVE PIZZAS
    const isPremium =
      req.vendor.subscriptionPlan === "premium";

    if (!isPremium) {
      const activePizzaCount = await db
        .collection("menuItems")
        .countDocuments({
          vendorEmail: req.vendor.email,
          status: { $ne: "Deleted" },
        });

      if (activePizzaCount >= 3) {
        return res.status(403).json({
          message:
            "Free plan allows maximum 3 active pizzas. Upgrade to Premium to add more.",
        });
      }
    }

    const menuItem = {
      name: name.trim(),
      category,
      price: Number(price),
      description: description.trim(),
      image,
      vendorEmail: req.vendor.email,
      rating: 0,
      status: "Pending",
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const result = await db.collection("menuItems").insertOne(menuItem);

    res.status(201).json({
      message: "Menu item added successfully",
      insertedId: result.insertedId,
      item: {
        ...menuItem,
        _id: result.insertedId,
      },
    });
  } catch (error) {
    console.error("Add menu item error:", error);

    res.status(500).json({
      message: "Failed to add menu item",
    });
  }
});

module.exports = router;
