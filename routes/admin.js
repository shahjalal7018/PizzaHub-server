
const express = require("express");
const { ObjectId } = require("mongodb");
require("dotenv").config();

const { getDB } = require("../config/db");

const router = express.Router();

const CLIENT_URL =
  process.env.CLIENT_URL || "http://localhost:3000";

let JWKS = null;

// ADMIN JWT VERIFICATION
async function verifyAdmin(req, res, next) {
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

    const admin = await db.collection("user").findOne({
      $or: conditions,
      role: "admin",
      isBlocked: { $ne: true },
    });

    if (!admin) {
      return res.status(403).json({
        message: "Admin access denied",
      });
    }

    req.admin = admin;
    req.adminAuthId = payload.sub;

    next();
  } catch (error) {
    console.error("ADMIN AUTH ERROR:", error.message);

    return res.status(401).json({
      message: "Authentication failed",
    });
  }
}

// GET ALL USERS
router.get("/users", verifyAdmin, async (req, res) => {
  try {
    const db = getDB();

    const users = await db.collection("user")
      .find(
        {},
        {
          projection: {
            id: 1,
            name: 1,
            email: 1,
            role: 1,
            image: 1,
            isBlocked: 1,
            subscriptionPlan: 1,
            createdAt: 1,
          },
        }
      )
      .sort({ createdAt: -1 })
      .toArray();

    const formattedUsers = users.map((user) => ({
      ...user,
      id: user.id || user._id.toString(),
    }));

    return res.json(formattedUsers);
  } catch (error) {
    console.error("Load users error:", error);

    return res.status(500).json({
      message: "Unable to load users",
    });
  }
});

// BLOCK / UNBLOCK USER
router.patch("/users/:id/status", verifyAdmin, async (req, res) => {
  try {
    const { isBlocked } = req.body;
    const userId = req.params.id;

    if (!userId || typeof isBlocked !== "boolean") {
      return res.status(400).json({
        message: "Valid user ID and isBlocked value are required",
      });
    }

    // Prevent blocking own admin account
    if (
      userId === req.adminAuthId ||
      userId === req.admin.id ||
      (req.admin._id && userId === req.admin._id.toString())
    ) {
      return res.status(400).json({
        message: "You cannot block your own admin account",
      });
    }

    const db = getDB();

    const conditions = [{ id: userId }];

    if (ObjectId.isValid(userId)) {
      conditions.push({
        _id: new ObjectId(userId),
      });
    }

    const result = await db.collection("user").updateOne(
      {
        $or: conditions,
        role: { $in: ["customer", "vendor"] },
      },
      {
        $set: { isBlocked },
      }
    );

    if (!result.matchedCount) {
      return res.status(404).json({
        message: "Customer or Vendor not found",
      });
    }

    return res.json({
      message: isBlocked
        ? "User blocked successfully"
        : "User unblocked successfully",
    });
  } catch (error) {
    console.error("Update user error:", error);

    return res.status(500).json({
      message: "Unable to update user",
    });
  }
});

// DELETE PIZZA
router.delete("/menu/:id", verifyAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        message: "Invalid Pizza ID",
      });
    }

    const db = getDB();

    const result = await db.collection("menuItems").deleteOne({
      _id: new ObjectId(id),
    });

    if (result.deletedCount === 0) {
      return res.status(404).json({
        message: "Pizza not found",
      });
    }

    return res.status(200).json({
      message: "Pizza deleted successfully",
      deletedId: id,
    });
  } catch (error) {
    console.error("PIZZA DELETE ERROR:", error);

    return res.status(500).json({
      message: "Unable to delete Pizza",
    });
  }
});

module.exports = router;
